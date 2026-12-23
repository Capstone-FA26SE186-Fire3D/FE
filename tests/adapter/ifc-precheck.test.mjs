import test from 'node:test';
import assert from 'node:assert/strict';
import { checkIfcHeader, scanIfcContent, ifcCriteria, precheckIfcFile } from '../../src/features/buildings/ifc-precheck.ts';
const header = "ISO-10303-21;\nHEADER;FILE_SCHEMA(('IFC4'));ENDSEC;\nDATA;\n";
const entities = '#1=IFCBUILDINGSTOREY();\n#2=IFCSPACE();\n#3=IFCDOOR();\n#4=IFCWALL();\n';

test('header accepts IFC schema but rejects foreign signature, extension, empty and oversized files', async () => {
  assert.deepEqual(await checkIfcHeader(new File([header], 'a.ifc')), { ok: true, schema: 'IFC4' });
  for (const file of [new File(['%PDF-1.0'], 'renamed.ifc'), new File([header], 'a.txt'), new File([], 'empty.ifc'), new File(['not step'], 'a.ifc'), new File([header.replace('IFC4', 'OTHER')], 'a.ifc')]) assert.equal((await checkIfcHeader(file)).ok, false);
  assert.equal((await checkIfcHeader(new File([header], 'a.ifc'), 3)).ok, false);
});
test('streaming parser counts split entities once and reports progress', async () => {
  const data = new TextEncoder().encode(header + entities), progress = [];
  const chunks = [data.slice(0, 77), data.slice(77, 95), data.slice(95)];
  const file = { size: data.length, stream: () => new ReadableStream({ start(c) { chunks.forEach(x => c.enqueue(x)); c.close(); } }) };
  const result = await scanIfcContent(file, { onProgress: n => progress.push(n) });
  assert.deepEqual(result, { storeys: 1, spaces: 1, doors: 1, walls: 1, slabs: 0, stairs: 0, stairFlights: 0, ramps: 0, rampFlights: 0 });
  assert.equal(progress.at(-1), 1); assert.ok(progress.every((x, i) => i === 0 || x >= progress[i - 1]));
});

test('STEP records ignore comments and quoted fake entities across every byte boundary', async () => {
  const body = header + "/* #90=IFCDOOR(); */#1\n=IFCBUILDINGSTOREY();#2=IFCSPACE('text; #91=IFCDOOR(); doubled '' quote');#3=IFCDOOR();#4=IFCWALL();#5=IFCSTAIR();#6=IFCSTAIRFLIGHT();#7=IFCSTAIRFLIGHT();#8=IFCRAMP();#9=IFCRAMPFLIGHT();#10=IFCBUILDINGSTOREY();#11=IFCSPACE();#12=IFCRELAGGREGATES('name; /* not comment */', $, $, $, #1,(#2));#13=IFCRELAGGREGATES('x',$,$,$,#10,(#11));";
  const bytes = new TextEncoder().encode(body);
  for (const chunkSize of [1, 2, 3, 7, 64, bytes.length]) {
    const file = { size: bytes.length, stream: () => new ReadableStream({ start(c) { for (let i = 0; i < bytes.length; i += chunkSize) c.enqueue(bytes.slice(i, i + chunkSize)); c.close(); } }) };
    assert.deepEqual(await scanIfcContent(file), { storeys: 2, spaces: 2, doors: 1, walls: 1, slabs: 0, stairs: 1, stairFlights: 2, ramps: 1, rampFlights: 1, occupiedStoreys: 2 });
  }
});
test('abort and stream failure release reader ownership', async () => {
  const controller = new AbortController(); controller.abort();
  const stream = new ReadableStream({ start(c) { c.close(); } });
  await assert.rejects(scanIfcContent({ size: 0, stream: () => stream }, { signal: controller.signal }), { name: 'AbortError' });
  assert.equal(stream.locked, false);
  const broken = new ReadableStream({ pull(c) { c.error(new Error('read failed')); } });
  await assert.rejects(scanIfcContent({ size: 1, stream: () => broken }), /read failed/);
  assert.equal(broken.locked, false);
});
test('missing stairs block known occupied floors, unknown occupancy only warns; units only warn', () => {
  const counts = { storeys: 2, spaces: 2, doors: 2, walls: 2, slabs: 0, stairs: 0 };
  assert.equal(ifcCriteria(counts).find(x => x.id === 'stair').blocking, false);
  const criteria = ifcCriteria({ ...counts, occupiedStoreys: 2, lengthUnit: 'millimetre' });
  assert.equal(criteria.find(x => x.id === 'stair').blocking, true);
  assert.equal(criteria.find(x => x.id === 'stair').passed, false);
  assert.equal(criteria.find(x => x.id === 'unit').blocking, false);
});
test('full precheck distinguishes header rejection, content rejection and usable model', async () => {
  assert.equal((await precheckIfcFile(new File(['bad'], 'a.ifc'))).stage, 'header');
  assert.equal((await precheckIfcFile(new File([header], 'a.ifc'))).status, 'blocked');
  assert.equal((await precheckIfcFile(new File([header + entities], 'a.ifc'))).status, 'passed');
});

test('IFC4 standard and elemented subtypes satisfy their parent door and shell criteria', async () => {
  const file = new File([header + '#1=IFCBUILDINGSTOREY();#2=IFCSPACE();#3=IFCDOORSTANDARDCASE();#4=IFCWALLELEMENTEDCASE();#5=IFCSLABSTANDARDCASE();#6=IFCSLABELEMENTEDCASE();'], 'synthetic-subtypes.ifc');
  const result = await precheckIfcFile(file);
  assert.equal(result.status, 'passed');
  assert.equal(result.counts.doors, 1);
  assert.equal(result.counts.walls, 1);
  assert.equal(result.counts.slabs, 2);
});

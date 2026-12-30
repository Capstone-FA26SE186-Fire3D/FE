import test from 'node:test';
import assert from 'node:assert/strict';
import { detectOrgIntent } from '../../src/features/org-ai/floating/org-intent.ts';

test('asking how, where or why stays a question even when the text names a draft', () => {
  for (const question of [
    'Bản nháp là gì?', 'Tạo kịch bản mẫu ở đâu?', 'Làm sao để tạo kịch bản ngoài giờ?',
    'Giải thích cách tạo kịch bản', 'Tôi muốn biết cách soạn kịch bản', 'TẠO KỊCH BẢN NHƯ THẾ NÀO',
    'Co nen tao kich ban moi khong?', 'Mục tiêu luyện tập nên mô tả điều gì?',
  ]) assert.equal(detectOrgIntent(question), 'Answer', question);
});

test('requests to compose a scenario, including polite questions, suggest a draft', () => {
  for (const request of [
    'Tạo kịch bản cháy chung cư', 'Bạn có thể soạn giúp tôi một kịch bản không?',
    'Viết cho tôi bản nháp ngoài giờ', 'Tao 1 kich ban', 'Đề xuất kịch bản trong giờ cho nhân viên.',
    'Tạo cho tôi một tình huống cháy', 'Soạn kịch bản theo quy định hiện hành',
  ]) assert.equal(detectOrgIntent(request), 'ScenarioDraft', request);
});

test('a noun, an ambiguous note or a negation cannot trigger a draft suggestion', () => {
  for (const text of ['', 'bản nháp', 'Scenario', 'Tầng 2, ngoài giờ', 'Nội dung kịch bản', 'Đừng tạo kịch bản', 'Không cần soạn bản nháp']) {
    assert.equal(detectOrgIntent(text), null, text);
  }
});

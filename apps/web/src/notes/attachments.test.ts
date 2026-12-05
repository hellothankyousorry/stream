import { describe, expect, it } from 'vitest';
import {
  attachmentIdFromUrl,
  attachmentImage,
  attachmentLink,
  isImageMime,
} from './attachments.js';

const ID = '0190a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b';

describe('attachmentImage / attachmentLink', () => {
  it('writes an image reference carrying the id', () => {
    expect(attachmentImage(ID, '照片.png')).toBe(`![照片.png](stream://attachment/${ID})`);
  });

  it('writes a link reference carrying the id', () => {
    expect(attachmentLink(ID, '附件.pdf')).toBe(`[附件.pdf](stream://attachment/${ID})`);
  });

  it('escapes a bracket in the label', () => {
    expect(attachmentImage(ID, 'a ] b')).toContain('a \\] b');
  });
});

describe('attachmentIdFromUrl', () => {
  it('accepts an attachment URL', () => {
    expect(attachmentIdFromUrl(`stream://attachment/${ID}`)).toBe(ID);
  });

  it('rejects other schemes and malformed ids', () => {
    expect(attachmentIdFromUrl('stream://note/x')).toBeNull();
    expect(attachmentIdFromUrl('https://example.com/a')).toBeNull();
    expect(attachmentIdFromUrl('stream://attachment/not-an-id')).toBeNull();
  });
});

describe('isImageMime', () => {
  it('recognises image types only', () => {
    expect(isImageMime('image/png')).toBe(true);
    expect(isImageMime('image/jpeg')).toBe(true);
    expect(isImageMime('application/pdf')).toBe(false);
    expect(isImageMime('text/plain')).toBe(false);
  });
});

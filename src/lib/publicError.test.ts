import { describe, expect, it, vi } from 'vitest';
import { PUBLIC_ERROR_MESSAGE, publicErrorMessage } from './publicError';

describe('publicErrorMessage', () => {
  it('never returns a provider error or request id', () => {
    const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const providerError = new Error('Insufficient Balance (request_id: secret-request-id)');

    expect(publicErrorMessage('AI request failed', providerError)).toBe(PUBLIC_ERROR_MESSAGE);
    expect(PUBLIC_ERROR_MESSAGE).not.toContain('secret-request-id');
    expect(PUBLIC_ERROR_MESSAGE).not.toContain('Balance');

    consoleSpy.mockRestore();
  });
});

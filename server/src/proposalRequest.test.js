import { test } from 'node:test';
import assert from 'node:assert/strict';
import { validateProposalRequest } from './proposalRequest.js';

test('proposal request requires consent and a valid contact', () => {
  assert.match(validateProposalRequest({ name: 'Иван', contact: 'test@example.com' }).error, /согласие/);
  assert.match(validateProposalRequest({ name: 'Иван', contact: 'bad', consent: true }).error, /email или телефон/);
  assert.deepEqual(validateProposalRequest({ name: 'Иван', contact: '+7 999 123-45-67', company: 'Склад', needs: '3D', consent: true }).data,
    { name: 'Иван', contact: '+7 999 123-45-67', company: 'Склад', needs: '3D' });
});

test('proposal request silently traps bot honeypot', () => {
  assert.equal(validateProposalRequest({ website: 'spam.example' }).honeypot, true);
});

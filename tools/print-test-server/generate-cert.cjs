#!/usr/bin/env node
/**
 * Генерирует самоподписанный сертификат localhost для Print Bridge.
 * Используется вместо PowerShell New-SelfSignedCertificate,
 * который недоступен на некоторых версиях Windows.
 */

const forge = require('node-forge');
const fs = require('fs');
const path = require('path');
const { pki } = forge;

const CERT_DIR = path.join(process.env.USERPROFILE || process.env.HOME, '.open-factory', 'qr-print-agent');
const CERT_PATH = path.join(CERT_DIR, 'localhost.crt');
const KEY_PATH = path.join(CERT_DIR, 'localhost.key');

console.log(`Создание сертификата в ${CERT_DIR}...`);

// Создаём директорию
fs.mkdirSync(CERT_DIR, { recursive: true });

// Генерируем RSA ключ 2048 бит
console.log('Генерация RSA ключа 2048 бит...');
const keys = pki.rsa.generateKeyPair(2048);

// Создаём сертификат
const cert = pki.createCertificate();
cert.publicKey = keys.publicKey;
cert.serialNumber = '01' + Date.now().toString(16);
cert.validity.notBefore = new Date();
cert.validity.notAfter = new Date();
cert.validity.notAfter.setFullYear(cert.validity.notBefore.getFullYear() + 2); // ~825 дней

// Subject / Issuer (self-signed)
const attrs = [
  { name: 'commonName', value: 'localhost' },
  { name: 'organizationName', value: 'Open-Factory' },
];
cert.setSubject(attrs);
cert.setIssuer(attrs);

// SAN (Subject Alternative Names)
cert.setExtensions([
  {
    name: 'subjectAltName',
    altNames: [
      { type: 2, value: 'localhost' },    // DNS
      { type: 7, ip: '127.0.0.1' },       // IP
    ],
  },
  {
    name: 'keyUsage',
    keyCertSign: true,
    digitalSignature: true,
    keyEncipherment: true,
  },
  {
    name: 'extKeyUsage',
    serverAuth: true,
  },
]);

// Подписываем
cert.sign(keys.privateKey, forge.md.sha256.create());

// Экспортируем PEM
const certPem = pki.certificateToPem(cert);
const keyPem = pki.privateKeyToPem(keys.privateKey);

fs.writeFileSync(CERT_PATH, certPem, 'utf8');
fs.writeFileSync(KEY_PATH, keyPem, 'utf8');

console.log('Сертификат создан:');
console.log(`  CRT: ${CERT_PATH} (${fs.statSync(CERT_PATH).size} байт)`);
console.log(`  KEY: ${KEY_PATH} (${fs.statSync(KEY_PATH).size} байт)`);
console.log('');
console.log('Действителен до:', cert.validity.notAfter.toLocaleDateString('ru-RU'));
console.log('OK');

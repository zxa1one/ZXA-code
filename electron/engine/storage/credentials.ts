import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto'
import { EngineError } from '../core/errors.js'

export interface CredentialVault {
  seal(text: string): Promise<string>
  open(ciphertext: string): Promise<string>
}

export function credentialUnavailable() {
  return new EngineError('credential-store', '系统凭据存储不可用或无法解密，请解锁后重试。', 'The system credential store is unavailable or could not decrypt the key. Unlock it and retry.')
}

export function keychainCredentialVault(keychain: { read(): Promise<string | null>; write(key: string): Promise<void> }): CredentialVault {
  async function masterKey(create: boolean) {
    const existing = await keychain.read()
    if (existing === null && create) {
      const key = randomBytes(32)
      await keychain.write(key.toString('base64url'))
      return key
    }
    if (!existing || !/^[A-Za-z0-9_-]{43}$/.test(existing)) throw credentialUnavailable()
    return Buffer.from(existing, 'base64url')
  }
  return {
    async seal(text) {
      const key = await masterKey(true)
      const nonce = randomBytes(12)
      const cipher = createCipheriv('aes-256-gcm', key, nonce)
      const encrypted = Buffer.concat([cipher.update(text, 'utf8'), cipher.final()])
      return Buffer.concat([nonce, cipher.getAuthTag(), encrypted]).toString('base64')
    },
    async open(ciphertext) {
      const key = await masterKey(false)
      const encoded = Buffer.from(ciphertext, 'base64')
      if (encoded.length <= 28) throw credentialUnavailable()
      const decipher = createDecipheriv('aes-256-gcm', key, encoded.subarray(0, 12))
      decipher.setAuthTag(encoded.subarray(12, 28))
      return Buffer.concat([decipher.update(encoded.subarray(28)), decipher.final()]).toString('utf8')
    },
  }
}

export function electronCredentialVault(storage: {
  isAsyncEncryptionAvailable(): Promise<boolean>
  getSelectedStorageBackend(): string
  encryptStringAsync(value: string): Promise<Buffer>
  decryptStringAsync(value: Buffer): Promise<{ result: string }>
},
  platform: NodeJS.Platform = process.platform,
): CredentialVault {
  async function check() {
    if (!await storage.isAsyncEncryptionAvailable()) throw credentialUnavailable()
    if (platform === 'linux' && !['gnome_libsecret', 'kwallet', 'kwallet5', 'kwallet6'].includes(storage.getSelectedStorageBackend())) {
      throw credentialUnavailable()
    }
  }
  return {
    async seal(text) {
      await check()
      return (await storage.encryptStringAsync(text)).toString('base64')
    },
    async open(ciphertext) {
      await check()
      if (!/^[A-Za-z0-9+/]+={0,2}$/.test(ciphertext)) throw credentialUnavailable()
      const { result } = await storage.decryptStringAsync(Buffer.from(ciphertext, 'base64'))
      return result
    },
  }
}

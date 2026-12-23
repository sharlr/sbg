package com.nexusrajan.sbge

import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import java.security.KeyStore
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

// AES-GCM via the AndroidKeyStore — used to keep the saved "remember me" password encrypted at rest.
private const val KS = "AndroidKeyStore"
private const val ALIAS = "sbg_login_key"

private fun key(): SecretKey {
    val ks = KeyStore.getInstance(KS).apply { load(null) }
    (ks.getEntry(ALIAS, null) as? KeyStore.SecretKeyEntry)?.let { return it.secretKey }
    val kg = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, KS)
    kg.init(
        KeyGenParameterSpec.Builder(ALIAS, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
            .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
            .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
            .build(),
    )
    return kg.generateKey()
}

/** Encrypt → Base64(iv ‖ ciphertext); null on any failure. */
fun encryptSecret(plain: String): String? = runCatching {
    val c = Cipher.getInstance("AES/GCM/NoPadding").apply { init(Cipher.ENCRYPT_MODE, key()) }
    Base64.encodeToString(c.iv + c.doFinal(plain.toByteArray(Charsets.UTF_8)), Base64.NO_WRAP)
}.getOrNull()

/** Reverse of [encryptSecret]; null if the blob is bad or the key was invalidated. */
fun decryptSecret(blob: String): String? = runCatching {
    val raw = Base64.decode(blob, Base64.NO_WRAP)
    val c = Cipher.getInstance("AES/GCM/NoPadding").apply { init(Cipher.DECRYPT_MODE, key(), GCMParameterSpec(128, raw.copyOfRange(0, 12))) }
    String(c.doFinal(raw.copyOfRange(12, raw.size)), Charsets.UTF_8)
}.getOrNull()

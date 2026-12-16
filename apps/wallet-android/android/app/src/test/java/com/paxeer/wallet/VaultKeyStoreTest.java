package com.paxeer.wallet;

import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;
import static org.junit.Assert.fail;

import java.security.SecureRandom;
import java.util.Arrays;
import javax.crypto.AEADBadTagException;
import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;
import org.junit.Test;

public class VaultKeyStoreTest {
    @Test
    public void productionPolicyRequiresStrongBiometricForEveryOperation() {
        VaultKeyStore.KeyPolicy policy = VaultKeyStore.POLICY;
        assertEquals("AES/GCM/NoPadding", policy.transformation());
        assertEquals(256, policy.keyBits);
        assertEquals(32, policy.secretBytes);
        assertEquals(128, policy.tagBits);
        assertEquals(3, policy.purposes);
        assertTrue(policy.authenticationRequired);
        assertTrue(policy.invalidatedByEnrollment);
        assertTrue(policy.randomizedEncryption);
        assertEquals(0, policy.authenticationTimeoutSeconds);
        assertEquals(2, policy.keyAuthenticator);
        assertEquals(15, policy.promptAuthenticator);
    }

    @Test
    public void policyCipherSealsAndAuthenticatesAThirtyTwoByteSecret() throws Exception {
        VaultKeyStore.KeyPolicy policy = VaultKeyStore.POLICY;
        KeyGenerator generator = KeyGenerator.getInstance(policy.algorithm);
        generator.init(policy.keyBits);
        SecretKey key = generator.generateKey();
        byte[] secret = new byte[policy.secretBytes];
        new SecureRandom().nextBytes(secret);
        Cipher seal = Cipher.getInstance(policy.transformation());
        seal.init(Cipher.ENCRYPT_MODE, key);
        byte[] encrypted = seal.doFinal(secret);
        assertFalse(Arrays.equals(secret, encrypted));
        assertEquals(policy.secretBytes + policy.tagBits / 8, encrypted.length);
        Cipher unlock = Cipher.getInstance(policy.transformation());
        unlock.init(Cipher.DECRYPT_MODE, key, new GCMParameterSpec(policy.tagBits, seal.getIV()));
        assertArrayEquals(secret, unlock.doFinal(encrypted));

        encrypted[0] ^= 1;
        unlock.init(Cipher.DECRYPT_MODE, key, new GCMParameterSpec(policy.tagBits, seal.getIV()));
        try {
            unlock.doFinal(encrypted);
            fail("A changed vault secret must fail authentication.");
        } catch (AEADBadTagException expected) {
            // The GCM tag prevents releasing a modified secret.
        }
    }

    @Test
    public void theThirdFailureIsTerminalAndLaterCallbacksAreIgnored() {
        VaultKeyStore.AuthenticationAttempt attempt = new VaultKeyStore.AuthenticationAttempt();
        assertFalse(attempt.failed());
        assertFalse(attempt.failed());
        assertTrue(attempt.failed());
        assertFalse(attempt.finish());
        assertFalse(attempt.failed());
    }

    @Test
    public void cancelAndSuccessAreTerminalEvenBeforeThreeFailures() {
        VaultKeyStore.AuthenticationAttempt attempt = new VaultKeyStore.AuthenticationAttempt();
        assertFalse(attempt.failed());
        assertTrue(attempt.finish());
        assertFalse(attempt.finish());
        assertFalse(attempt.failed());
        VaultKeyStore.AuthenticationAttempt next = new VaultKeyStore.AuthenticationAttempt();
        assertFalse(next.failed());
        assertFalse(next.failed());
        assertTrue(next.failed());
    }
}

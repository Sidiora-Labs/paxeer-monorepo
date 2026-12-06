package com.paxeer.wallet;

import android.content.Context;
import android.content.SharedPreferences;
import android.os.Build;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyPermanentlyInvalidatedException;
import android.security.keystore.KeyProperties;
import android.util.Base64;
import androidx.biometric.BiometricManager;
import androidx.biometric.BiometricPrompt;
import androidx.core.content.ContextCompat;
import androidx.fragment.app.FragmentActivity;
import java.security.KeyStore;
import java.security.SecureRandom;
import java.util.Arrays;
import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;

public final class VaultKeyStore {
    static final KeyPolicy POLICY = new KeyPolicy();
    private static final String ALIAS = "com.paxeer.wallet.vault-key.v1";
    private final FragmentActivity activity;
    private final SharedPreferences storage;
    private Runnable cancelPending;

    public interface Callback<T> {
        void success(T value);
        void failure(String code);
    }

    public VaultKeyStore(FragmentActivity activity) {
        this.activity = activity;
        storage = activity.getSharedPreferences("paxeer-vault-key", Context.MODE_PRIVATE);
    }

    public void create(Callback<Boolean> callback) {
        if (cancelPending != null) {
            callback.failure("AUTH_BUSY");
            return;
        }
        boolean generated = false;
        try {
            KeyStore keys = keys();
            if (keys.containsAlias(ALIAS) || storage.contains("sealed")) {
                if (!keys.containsAlias(ALIAS) || !storage.contains("sealed") || !storage.contains("iv")) {
                    callback.failure("KEY_INVALIDATED");
                } else {
                    // Cipher initialization also detects a key invalidated by new enrolment.
                    decryptCipher(keys);
                    callback.success(false);
                }
                return;
            }
            if (!available()) {
                callback.failure("AUTH_UNAVAILABLE");
                return;
            }
            KeyGenerator generator = KeyGenerator.getInstance(POLICY.algorithm, "AndroidKeyStore");
            KeyGenParameterSpec.Builder builder = new KeyGenParameterSpec.Builder(ALIAS, POLICY.purposes)
                    .setKeySize(POLICY.keyBits)
                    .setBlockModes(POLICY.blockMode)
                    .setEncryptionPaddings(POLICY.padding)
                    .setRandomizedEncryptionRequired(POLICY.randomizedEncryption)
                    .setUserAuthenticationRequired(POLICY.authenticationRequired)
                    .setInvalidatedByBiometricEnrollment(POLICY.invalidatedByEnrollment);
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                builder.setUserAuthenticationParameters(POLICY.authenticationTimeoutSeconds, POLICY.keyAuthenticator);
            } else {
                // A per-operation CryptoObject on Android 8/9/10 permits biometric authentication only.
                builder.setUserAuthenticationValidityDurationSeconds(-1);
            }
            generator.init(builder.build());
            SecretKey key = generator.generateKey();
            generated = true;
            Cipher cipher = Cipher.getInstance(POLICY.transformation());
            cipher.init(Cipher.ENCRYPT_MODE, key);
            authenticate(cipher, activity.getString(R.string.biometric_create_reason), new Callback<Cipher>() {
                @Override
                public void success(Cipher authenticated) {
                    byte[] secret = new byte[POLICY.secretBytes];
                    try {
                        new SecureRandom().nextBytes(secret);
                        byte[] sealed = authenticated.doFinal(secret);
                        boolean saved = storage.edit()
                                .putString("sealed", Base64.encodeToString(sealed, Base64.NO_WRAP))
                                .putString("iv", Base64.encodeToString(authenticated.getIV(), Base64.NO_WRAP))
                                .commit();
                        if (!saved) {
                            throw new IllegalStateException("Vault key could not be saved.");
                        }
                        callback.success(true);
                    } catch (Exception exception) {
                        discardCreatedKey();
                        callback.failure("KEY_STORAGE_FAILED");
                    } finally {
                        Arrays.fill(secret, (byte) 0);
                    }
                }

                @Override
                public void failure(String code) {
                    discardCreatedKey();
                    callback.failure(code);
                }
            });
        } catch (Exception exception) {
            if (generated) {
                discardCreatedKey();
            }
            callback.failure(errorCode(exception));
        }
    }

    public void unlock(String reason, Callback<byte[]> callback) {
        if (cancelPending != null) {
            callback.failure("AUTH_BUSY");
            return;
        }
        try {
            KeyStore keys = keys();
            if (!keys.containsAlias(ALIAS) || !storage.contains("sealed") || !storage.contains("iv")) {
                callback.failure("KEY_NOT_FOUND");
                return;
            }
            byte[] sealed = Base64.decode(storage.getString("sealed", ""), Base64.NO_WRAP);
            authenticate(decryptCipher(keys), reason, new Callback<Cipher>() {
                @Override
                public void success(Cipher authenticated) {
                    byte[] secret = null;
                    try {
                        secret = authenticated.doFinal(sealed);
                        if (secret.length != POLICY.secretBytes) {
                            throw new IllegalStateException("Invalid vault secret.");
                        }
                        callback.success(secret);
                    } catch (Exception exception) {
                        callback.failure("KEY_INVALIDATED");
                    } finally {
                        if (secret != null) {
                            Arrays.fill(secret, (byte) 0);
                        }
                    }
                }

                @Override
                public void failure(String code) {
                    callback.failure(code);
                }
            });
        } catch (Exception exception) {
            callback.failure(errorCode(exception));
        }
    }

    public void remove(Callback<Void> callback) {
        cancel();
        try {
            keys().deleteEntry(ALIAS);
            if (!storage.edit().clear().commit()) {
                throw new IllegalStateException("Vault key could not be removed.");
            }
            callback.success(null);
        } catch (Exception exception) {
            callback.failure("KEY_STORAGE_FAILED");
        }
    }

    public void cancel() {
        if (cancelPending != null) {
            cancelPending.run();
        }
    }

    private Cipher decryptCipher(KeyStore keys) throws Exception {
        byte[] iv = Base64.decode(storage.getString("iv", ""), Base64.NO_WRAP);
        Cipher cipher = Cipher.getInstance(POLICY.transformation());
        cipher.init(Cipher.DECRYPT_MODE, (SecretKey) keys.getKey(ALIAS, null), new GCMParameterSpec(POLICY.tagBits, iv));
        return cipher;
    }

    private boolean available() {
        return BiometricManager.from(activity).canAuthenticate(POLICY.promptAuthenticator)
                == BiometricManager.BIOMETRIC_SUCCESS;
    }

    private void authenticate(Cipher cipher, String reason, Callback<Cipher> callback) {
        if (!available()) {
            callback.failure("AUTH_UNAVAILABLE");
            return;
        }
        AuthenticationAttempt attempt = new AuthenticationAttempt();
        BiometricPrompt[] active = new BiometricPrompt[1];
        Runnable cancel = () -> {
            if (attempt.finish()) {
                cancelPending = null;
                active[0].cancelAuthentication();
                callback.failure("AUTH_CANCELLED");
            }
        };
        active[0] = new BiometricPrompt(activity, ContextCompat.getMainExecutor(activity),
                new BiometricPrompt.AuthenticationCallback() {
                    @Override
                    public void onAuthenticationSucceeded(BiometricPrompt.AuthenticationResult result) {
                        if (!attempt.finish()) {
                            return;
                        }
                        cancelPending = null;
                        BiometricPrompt.CryptoObject crypto = result.getCryptoObject();
                        if (crypto == null || crypto.getCipher() != cipher) {
                            callback.failure("AUTH_FAILED");
                            return;
                        }
                        callback.success(crypto.getCipher());
                    }

                    @Override
                    public void onAuthenticationFailed() {
                        if (attempt.failed()) {
                            cancelPending = null;
                            active[0].cancelAuthentication();
                            callback.failure("AUTH_FAILED");
                        }
                    }

                    @Override
                    public void onAuthenticationError(int code, CharSequence message) {
                        if (attempt.finish()) {
                            cancelPending = null;
                            boolean cancelled = code == BiometricPrompt.ERROR_NEGATIVE_BUTTON
                                    || code == BiometricPrompt.ERROR_USER_CANCELED
                                    || code == BiometricPrompt.ERROR_CANCELED;
                            callback.failure(cancelled ? "AUTH_CANCELLED" : "AUTH_FAILED");
                        }
                    }
                });
        cancelPending = cancel;
        try {
            BiometricPrompt.PromptInfo info = new BiometricPrompt.PromptInfo.Builder()
                    .setTitle(activity.getString(R.string.biometric_title))
                    .setSubtitle(reason)
                    .setNegativeButtonText(activity.getString(R.string.biometric_cancel))
                    .setAllowedAuthenticators(POLICY.promptAuthenticator)
                    .setConfirmationRequired(true)
                    .build();
            active[0].authenticate(info, new BiometricPrompt.CryptoObject(cipher));
        } catch (RuntimeException exception) {
            if (attempt.finish()) {
                cancelPending = null;
                active[0].cancelAuthentication();
                callback.failure("AUTH_UNAVAILABLE");
            }
        }
    }

    private static KeyStore keys() throws Exception {
        KeyStore keys = KeyStore.getInstance("AndroidKeyStore");
        keys.load(null);
        return keys;
    }

    private void discardCreatedKey() {
        try {
            keys().deleteEntry(ALIAS);
            storage.edit().clear().commit();
        } catch (Exception ignored) {
            // An incomplete slot is refused on the next create/unlock and can be removed explicitly.
        }
    }

    private static String errorCode(Exception exception) {
        return exception instanceof KeyPermanentlyInvalidatedException ? "KEY_INVALIDATED" : "KEY_STORAGE_FAILED";
    }

    static final class KeyPolicy {
        final String algorithm = "AES";
        final String blockMode = "GCM";
        final String padding = "NoPadding";
        final int purposes = KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT;
        final int keyBits = 256;
        final int secretBytes = 32;
        final int tagBits = 128;
        final boolean randomizedEncryption = true;
        final boolean authenticationRequired = true;
        final boolean invalidatedByEnrollment = true;
        final int authenticationTimeoutSeconds = 0;
        final int keyAuthenticator = KeyProperties.AUTH_BIOMETRIC_STRONG;
        final int promptAuthenticator = BiometricManager.Authenticators.BIOMETRIC_STRONG;

        String transformation() {
            return algorithm + "/" + blockMode + "/" + padding;
        }
    }

    static final class AuthenticationAttempt {
        private int failures;
        private boolean finished;

        boolean failed() {
            return !finished && ++failures >= 3 && finish();
        }

        boolean finish() {
            if (finished) {
                return false;
            }
            finished = true;
            return true;
        }
    }
}

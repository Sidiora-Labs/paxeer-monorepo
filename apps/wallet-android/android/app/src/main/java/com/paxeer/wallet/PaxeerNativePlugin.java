package com.paxeer.wallet;

import android.content.Intent;
import android.graphics.Color;
import android.os.SystemClock;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.webkit.WebView;
import android.widget.FrameLayout;
import android.widget.TextView;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

@CapacitorPlugin(name = "PaxeerNative")
public final class PaxeerNativePlugin extends Plugin {
    private final ResumeLock resumeLock = new ResumeLock();
    private VaultKeyStore vaultKeys;
    private FrameLayout cover;
    private boolean foreground;

    @Override
    public void load() {
        vaultKeys = new VaultKeyStore(getActivity());
        // Included in Capacitor's own bootstrap, before the wallet's application scripts.
        bridge.injectScriptBeforeLoad("paxeer-native.js");
        cover = new FrameLayout(getContext());
        cover.setBackgroundColor(Color.BLACK);
        cover.setClickable(true);
        cover.setFocusable(true);
        cover.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_YES);
        TextView label = new TextView(getContext());
        label.setText(R.string.resume_lock_cover);
        label.setTextColor(Color.WHITE);
        label.setGravity(Gravity.CENTER);
        cover.addView(label, new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        cover.setVisibility(View.GONE);
        ViewGroup content = getActivity().findViewById(android.R.id.content);
        content.addView(cover, new ViewGroup.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
    }

    @PluginMethod
    public void vaultKeyCreate(PluginCall call) {
        getActivity().runOnUiThread(() -> {
            if (!requireForeground(call)) {
                return;
            }
            vaultKeys.create(new VaultKeyStore.Callback<Boolean>() {
                @Override
                public void success(Boolean created) {
                    call.resolve(new JSObject().put("created", created));
                }

                @Override
                public void failure(String code) {
                    rejectAuthentication(call, code);
                }
            });
        });
    }

    @PluginMethod
    public void vaultKeyUnlock(PluginCall call) {
        String reason = call.getString("reason");
        if (reason == null || reason.trim().isEmpty() || reason.length() > 200) {
            call.reject("An unlock reason is required.", "INVALID_ARGUMENT");
            return;
        }
        getActivity().runOnUiThread(() -> {
            if (!requireForeground(call)) {
                return;
            }
            vaultKeys.unlock(reason.trim(), new VaultKeyStore.Callback<byte[]>() {
                @Override
                public void success(byte[] secret) {
                    JSArray bytes = new JSArray();
                    for (byte value : secret) {
                        bytes.put(value & 0xff);
                    }
                    call.resolve(new JSObject().put("secret", bytes));
                }

                @Override
                public void failure(String code) {
                    rejectAuthentication(call, code);
                }
            });
        });
    }

    @PluginMethod
    public void vaultKeyRemove(PluginCall call) {
        getActivity().runOnUiThread(() -> vaultKeys.remove(new VaultKeyStore.Callback<Void>() {
            @Override
            public void success(Void value) {
                call.resolve();
            }

            @Override
            public void failure(String code) {
                rejectAuthentication(call, code);
            }
        }));
    }

    @PluginMethod
    public void resumeLockConfigure(PluginCall call) {
        Object value = call.getData().opt("afterMs");
        if (!(value instanceof Number)) {
            call.reject("A resume lock interval is required.", "INVALID_ARGUMENT");
            return;
        }
        double afterMs = ((Number) value).doubleValue();
        if (!Double.isFinite(afterMs) || afterMs != Math.floor(afterMs)
                || afterMs < 0 || afterMs > Integer.MAX_VALUE) {
            call.reject("Invalid resume lock interval.", "INVALID_ARGUMENT");
            return;
        }
        getActivity().runOnUiThread(() -> {
            resumeLock.configure((long) afterMs);
            call.resolve();
        });
    }

    // The injected facade acknowledges only after the web listener has finished its lock/unlock work.
    @PluginMethod
    public void resumeLockHandled(PluginCall call) {
        Object value = call.getData().opt("generation");
        if (!(value instanceof Number)) {
            call.reject("Invalid resume event.", "INVALID_ARGUMENT");
            return;
        }
        long generation = ((Number) value).longValue();
        if (generation <= 0 || ((Number) value).doubleValue() != generation) {
            call.reject("Invalid resume event.", "INVALID_ARGUMENT");
            return;
        }
        getActivity().runOnUiThread(() -> bridge.getWebView().postVisualStateCallback(generation,
                new WebView.VisualStateCallback() {
                    @Override
                    public void onComplete(long requestId) {
                        if (resumeLock.acknowledge(requestId) && foreground) {
                            hideCover();
                        }
                        call.resolve();
                    }
                }));
    }

    @Override
    @PluginMethod(returnType = PluginMethod.RETURN_NONE)
    public void addListener(PluginCall call) {
        getActivity().runOnUiThread(() -> super.addListener(call));
    }

    @Override
    @PluginMethod(returnType = PluginMethod.RETURN_NONE)
    public void removeListener(PluginCall call) {
        getActivity().runOnUiThread(() -> super.removeListener(call));
    }

    @Override
    protected void handleOnPause() {
        foreground = false;
        showCover();
    }

    @Override
    protected void handleOnStop() {
        resumeLock.background(SystemClock.elapsedRealtime());
        vaultKeys.cancel();
    }

    @Override
    protected void handleOnResume() {
        foreground = true;
        ResumeLock.Resumed resumed = resumeLock.resume(SystemClock.elapsedRealtime());
        if (resumed != null) {
            showCover();
            notifyListeners("appResumed", new JSObject()
                    .put("backgroundMs", resumed.backgroundMs)
                    .put("_generation", resumed.generation), true);
        } else if (!resumeLock.isPending()) {
            hideCover();
        }
    }

    @Override
    protected void handleOnNewIntent(Intent intent) {
        if (Intent.ACTION_VIEW.equals(intent.getAction())) {
            acceptDeepLink(intent.getDataString());
        }
    }

    public boolean acceptDeepLink(String value) {
        String url = DeepLinks.parse(value);
        if (url == null) {
            return false;
        }
        notifyListeners("deepLink", new JSObject().put("url", url), true);
        return true;
    }

    @Override
    protected void handleOnDestroy() {
        vaultKeys.cancel();
        if (cover.getParent() instanceof ViewGroup) {
            ((ViewGroup) cover.getParent()).removeView(cover);
        }
    }

    private boolean requireForeground(PluginCall call) {
        if (!foreground) {
            rejectAuthentication(call, "AUTH_CANCELLED");
        }
        return foreground;
    }

    private void rejectAuthentication(PluginCall call, String code) {
        call.reject(getContext().getString(R.string.biometric_failed), code);
    }

    private void showCover() {
        bridge.getWebView().setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO_HIDE_DESCENDANTS);
        cover.setVisibility(View.VISIBLE);
        cover.bringToFront();
    }

    private void hideCover() {
        cover.setVisibility(View.GONE);
        bridge.getWebView().setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_AUTO);
    }
}

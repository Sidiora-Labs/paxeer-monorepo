package com.paxeer.wallet;

import android.content.ActivityNotFoundException;
import android.net.Uri;
import android.net.http.SslError;
import android.os.Bundle;
import android.view.WindowManager;
import android.webkit.SslErrorHandler;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebView;
import android.widget.Toast;
import androidx.activity.OnBackPressedCallback;
import androidx.browser.customtabs.CustomTabsIntent;
import com.getcapacitor.BridgeActivity;
import com.getcapacitor.BridgeWebViewClient;
import java.net.URI;
import java.net.URISyntaxException;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_SECURE);
        registerPlugin(PaxeerNativePlugin.class);
        super.onCreate(savedInstanceState);
        if (bridge == null) {
            return;
        }

        WebView webView = bridge.getWebView();
        webView.getSettings().setSupportMultipleWindows(false);
        webView.getSettings().setJavaScriptCanOpenWindowsAutomatically(false);
        bridge.setWebViewClient(new BridgeWebViewClient(bridge) {
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                return routeNavigation(request.getUrl().toString(), request.isForMainFrame());
            }

            @Override
            @SuppressWarnings("deprecation")
            public boolean shouldOverrideUrlLoading(WebView view, String url) {
                return routeNavigation(url, true);
            }

            @Override
            public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
                if (request.isForMainFrame() && !request.getUrl().toString().equals(bridge.getErrorUrl())) {
                    super.onReceivedError(view, request, error);
                }
            }

            @Override
            public void onReceivedHttpError(WebView view, WebResourceRequest request, WebResourceResponse response) {
                if (request.isForMainFrame() && !request.getUrl().toString().equals(bridge.getErrorUrl())) {
                    super.onReceivedHttpError(view, request, response);
                }
            }

            @Override
            public void onReceivedSslError(WebView view, SslErrorHandler handler, SslError error) {
                handler.cancel();
                if (error.getUrl().equals(view.getUrl())) {
                    view.loadUrl(bridge.getErrorUrl());
                }
            }
        });

        getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) {
            @Override
            public void handleOnBackPressed() {
                if (webView.canGoBack()) {
                    webView.goBack();
                } else {
                    setEnabled(false);
                    getOnBackPressedDispatcher().onBackPressed();
                    setEnabled(true);
                }
            }
        });
    }

    private boolean routeNavigation(String url, boolean mainFrame) {
        if (mainFrame && url.regionMatches(true, 0, "wc:", 0, 3)) {
            ((PaxeerNativePlugin) bridge.getPlugin("PaxeerNative").getInstance()).acceptDeepLink(url);
            return true;
        }
        ShellNavigation.Destination destination = ShellNavigation.destination(url);
        if (destination == ShellNavigation.Destination.WALLET) {
            return false;
        }
        if (mainFrame && destination == ShellNavigation.Destination.EXTERNAL) {
            try {
                new CustomTabsIntent.Builder().build().launchUrl(this, Uri.parse(url));
            } catch (ActivityNotFoundException exception) {
                Toast.makeText(this, R.string.browser_unavailable, Toast.LENGTH_LONG).show();
            }
        }
        return true;
    }
}

// Kept independent of Android so the same policy is exercised by JVM unit tests.
final class ShellNavigation {
    enum Destination { WALLET, EXTERNAL, BLOCKED }

    private ShellNavigation() {}

    static Destination destination(String url) {
        if (url == null) {
            return Destination.BLOCKED;
        }
        try {
            URI uri = new URI(url);
            String scheme = uri.getScheme();
            String host = uri.getHost();
            if (host == null || uri.getRawUserInfo() != null || uri.getPort() > 65535) {
                return Destination.BLOCKED;
            }
            if ("https".equalsIgnoreCase(scheme)
                    && "paxportwallet.com".equalsIgnoreCase(host)
                    && (uri.getPort() == -1 || uri.getPort() == 443)) {
                return Destination.WALLET;
            }
            if ("https".equalsIgnoreCase(scheme) || "http".equalsIgnoreCase(scheme)) {
                return Destination.EXTERNAL;
            }
        } catch (URISyntaxException exception) {
            return Destination.BLOCKED;
        }
        return Destination.BLOCKED;
    }
}

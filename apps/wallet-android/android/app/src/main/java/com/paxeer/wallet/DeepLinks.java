package com.paxeer.wallet;

import java.net.URI;
import java.net.URISyntaxException;
import java.util.Locale;

public final class DeepLinks {
    private DeepLinks() {}

    /** Preserve pairing parameters and route fragments for the wallet's link consumer. */
    public static String parse(String value) {
        if (value == null || value.length() > 8192) {
            return null;
        }
        for (int i = 0; i < value.length(); i++) {
            if (Character.isWhitespace(value.charAt(i)) || Character.isISOControl(value.charAt(i))) {
                return null;
            }
        }
        try {
            URI uri = new URI(value);
            if ("wc".equalsIgnoreCase(uri.getScheme())) {
                // Pairing validation belongs to the broker; never reinterpret it as a web URL.
                return uri.isOpaque() && uri.getRawFragment() == null
                        && !uri.getRawSchemeSpecificPart().isEmpty() ? value : null;
            }
            if (!"https".equalsIgnoreCase(uri.getScheme())
                    || !"paxportwallet.com".equalsIgnoreCase(uri.getHost())
                    || uri.getRawUserInfo() != null
                    || (uri.getPort() != -1 && uri.getPort() != 443)) {
                return null;
            }
            String path = uri.getRawPath();
            if (path == null || !path.startsWith("/wallet/") || !uri.normalize().getRawPath().equals(path)) {
                return null;
            }
            String lower = path.toLowerCase(Locale.ROOT);
            if (lower.contains("%2e") || lower.contains("%2f") || lower.contains("%5c")
                    || lower.contains("%25") || lower.contains("%00")) {
                return null;
            }
            return value;
        } catch (URISyntaxException exception) {
            return null;
        }
    }
}

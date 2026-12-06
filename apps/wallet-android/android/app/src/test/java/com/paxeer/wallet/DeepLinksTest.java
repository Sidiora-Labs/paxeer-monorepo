package com.paxeer.wallet;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNull;

import org.junit.Test;

public class DeepLinksTest {
    @Test
    public void pairingUriReachesTheConsumerUnchanged() {
        String topic = "a".repeat(64);
        String secret = "b".repeat(64);
        String uri = "wc:" + topic + "@2?relay-protocol=irn&symKey=" + secret + "&expiryTimestamp=2000000000";
        assertEquals(uri, DeepLinks.parse(uri));
        assertEquals(uri.replace("wc:", "WC:"), DeepLinks.parse(uri.replace("wc:", "WC:")));
    }

    @Test
    public void walletRoutesKeepTheirQueryAndFragment() {
        for (String url : new String[] {
                "https://paxportwallet.com/wallet/",
                "https://paxportwallet.com/wallet/#/wallet/receive",
                "https://paxportwallet.com/wallet/send?asset=PAX&amount=1#review",
                "https://PAXPORTWALLET.COM:443/wallet/contacts/Alice%20Smith"
        }) {
            assertEquals(url, DeepLinks.parse(url));
        }
    }

    @Test
    public void combinedWalletLinksReachTheConsumerUnchanged() {
        for (String url : new String[] {
                "https://paxportwallet.com/wallet/#/wallet/tx/0x" + "a".repeat(64),
                "https://paxportwallet.com/wallet/#/wallet/send",
                "https://paxportwallet.com/wallet/?screen=send&to=0x" + "b".repeat(40) + "&amount=1",
                "https://paxportwallet.com/wallet/auth/callback/?code=abc",
                "https://paxportwallet.com/wallet/?screen=send&amount=1#/wallet/send"
        }) {
            assertEquals(url, url, DeepLinks.parse(url));
        }
    }

    @Test
    public void untrustedOriginsSchemesAndPathsAreRefused() {
        for (String url : new String[] {
                null, "", "wc:", "wc://pairing", "wc:pairing#fragment",
                "javascript:alert(1)", "intent://wallet", "file:///wallet/", "/wallet/",
                "http://paxportwallet.com/wallet/", "https://paxportwallet.com/",
                "https://evoswap.app/wallet/", "https://paxportwallet.com/wallet/%2e%2e/",
                "https://paxportwallet.com/wallet", "https://paxportwallet.com/wallet-other/",
                "https://paxportwallet.com.evil.example/wallet/",
                "https://sub.paxportwallet.com/wallet/", "https://paxportwallet.com./wallet/",
                "https://paxportwallet.com:8443/wallet/", "https://paxportwallet.com:99999/wallet/",
                "https://evil.example@paxportwallet.com/wallet/",
                "https://paxportwallet.com@evil.example/wallet/",
                "https://paxportwallet.com/wallet/../auth/",
                "https://paxportwallet.com/wallet/%2e%2E/auth/",
                "https://paxportwallet.com/wallet/%252e%252e/auth/",
                "https://paxportwallet.com/wallet/%2Fauth/",
                "https://paxportwallet.com/wallet/%5Cauth/",
                "https://paxportwallet.com/wallet/%00",
                "https://paxportwallet.com\\@evil.example/wallet/",
                "https://paxportwallet.com/wallet/\n", " wc:pairing", "wc:bad pairing", "wc:%zz"
        }) {
            assertNull(url, DeepLinks.parse(url));
        }
    }

    @Test
    public void oversizedIntentsAreRefused() {
        assertNull(DeepLinks.parse("wc:" + "a".repeat(8192)));
    }
}

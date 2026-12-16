package com.paxeer.wallet;

import static org.junit.Assert.assertEquals;

import org.junit.Test;

public class ShellConfigTest {
    @Test
    public void walletNavigationUsesOnlyTheHttpsWalletOrigin() {
        for (String url : new String[] {
                "https://paxportwallet.com/wallet/",
                "https://paxportwallet.com/wallet/send?asset=PAX#review",
                "https://paxportwallet.com/wallet/#/settings",
                "https://paxportwallet.com/.well-known/assetlinks.json",
                "https://paxportwallet.com/",
                "https://PAXPORTWALLET.COM:443/wallet/"
        }) {
            assertEquals(url, ShellNavigation.Destination.WALLET, ShellNavigation.destination(url));
        }
    }

    @Test
    public void otherWebOriginsLeaveTheWebView() {
        for (String url : new String[] {
                "https://example.com/",
                "https://api.paxscan.io",
                "https://supabase.paxeer.app",
                "https://sub.paxportwallet.com/wallet/",
                "https://paxportwallet.com.example.com/wallet/",
                "https://paxportwallet.com./wallet/",
                "https://paxportwallet.com:8443/wallet/",
                "http://paxportwallet.com/wallet/",
                "https://example.com/?next=https://paxportwallet.com/wallet/",
                "https://localhost/index.html"
        }) {
            assertEquals(url, ShellNavigation.Destination.EXTERNAL, ShellNavigation.destination(url));
        }
    }

    @Test
    public void malformedAndExecutableUrlsNeverEnterTheWalletOrBrowser() {
        for (String url : new String[] {
                null, "", "/wallet/", "//paxportwallet.com/wallet/",
                "https://paxportwallet.com@evil.example/",
                "https://evil.example@paxportwallet.com/",
                "https://paxportwallet.com%2eevil.example/",
                "https://paxportwallet.com\\@evil.example/",
                "https://paxportwallet.com:99999/",
                "https://paxportwallet.com/\n",
                "javascript:alert(1)", "data:text/html,test",
                "file:///android_asset/public/index.html", "content://wallet/",
                "intent://paxportwallet.com/", "wc:pairing"
        }) {
            assertEquals(url, ShellNavigation.Destination.BLOCKED, ShellNavigation.destination(url));
        }
    }
}

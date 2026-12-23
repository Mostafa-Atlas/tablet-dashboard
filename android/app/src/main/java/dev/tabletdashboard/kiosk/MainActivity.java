package dev.tabletdashboard.kiosk;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.content.SharedPreferences;
import android.graphics.Color;
import android.graphics.Insets;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.text.InputType;
import android.view.View;
import android.view.WindowInsets;
import android.view.WindowManager;
import android.webkit.WebResourceRequest;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.EditText;
import android.widget.FrameLayout;

import java.net.URI;
import java.net.URISyntaxException;
import java.util.Locale;

public final class MainActivity extends Activity {
    private static final String URL_SETTING = "dashboard_url";

    private SharedPreferences settings;
    private WebView browser;
    private volatile Uri dashboardOrigin;

    @Override
    public void onCreate(Bundle savedState) {
        super.onCreate(savedState);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        settings = getSharedPreferences("dashboard", MODE_PRIVATE);
        browser = new WebView(this);
        browser.setBackgroundColor(Color.rgb(16, 18, 26));
        browser.getSettings().setJavaScriptEnabled(true);
        browser.getSettings().setDomStorageEnabled(true);
        browser.getSettings().setAllowFileAccess(false);
        browser.getSettings().setAllowContentAccess(false);
        if (Build.VERSION.SDK_INT >= 35) {
            browser.setOnApplyWindowInsetsListener((view, insets) -> {
                Insets bars = insets.getInsets(WindowInsets.Type.systemBars() | WindowInsets.Type.displayCutout());
                view.setPadding(bars.left, bars.top, bars.right, bars.bottom);
                return insets;
            });
        }
        browser.setWebViewClient(new DashboardClient());
        setContentView(browser);

        String address = settings.getString(URL_SETTING, "");
        if (originOf(address) == null) editAddress(true);
        else loadDashboard(address);
    }

    private static Uri originOf(String address) {
        try {
            URI url = new URI(address);
            int port = url.getPort();
            if (!"https".equalsIgnoreCase(url.getScheme()) || url.getHost() == null || url.getUserInfo() != null
                    || port == 0 || port > 65535) return null;
            return Uri.parse(new URI("https", null, url.getHost().toLowerCase(Locale.ROOT),
                    port == 443 ? -1 : port, null, null, null).toString());
        } catch (URISyntaxException | IllegalArgumentException e) {
            return null;
        }
    }

    private boolean isDashboard(String address) {
        Uri origin = dashboardOrigin;
        return origin != null && address != null && origin.equals(originOf(address));
    }

    private void loadDashboard(String address) {
        Uri nextOrigin = originOf(address);
        dashboardOrigin = nextOrigin;
        browser.loadUrl(address);
    }

    private void editAddress(boolean firstLaunch) {
        EditText address = new EditText(this);
        address.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_URI);
        address.setSingleLine();
        address.setHint("https://dashboard.example.com");
        address.setText(settings.getString(URL_SETTING, ""));
        FrameLayout field = new FrameLayout(this);
        int inset = (int) (24 * getResources().getDisplayMetrics().density);
        field.setPadding(inset, 0, inset, 0);
        field.addView(address, new FrameLayout.LayoutParams(-1, -2));
        AlertDialog dialog = new AlertDialog.Builder(this)
                .setTitle("Dashboard address")
                .setMessage("Enter the HTTPS address of your tablet dashboard.")
                .setView(field)
                .setNegativeButton(firstLaunch ? "Exit" : "Cancel", (ignored, button) -> { if (firstLaunch) finish(); })
                .setPositiveButton("Open dashboard", null)
                .create();
        dialog.setOnCancelListener(ignored -> { if (firstLaunch) finish(); });
        dialog.setOnShowListener(ignored -> dialog.getButton(AlertDialog.BUTTON_POSITIVE).setOnClickListener(view -> {
            String input = address.getText().toString().trim();
            if (originOf(input) == null) {
                address.setError("Enter a valid HTTPS address");
                return;
            }
            settings.edit().putString(URL_SETTING, input).apply();
            loadDashboard(input);
            dialog.dismiss();
        }));
        dialog.show();
    }

    private final class DashboardClient extends WebViewClient {
        @Override
        public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
            Uri url = request.getUrl();
            if (isDashboard(url.toString())) return false;
            if (request.isForMainFrame() && request.hasGesture() && "https".equalsIgnoreCase(url.getScheme())) {
                try { startActivity(new Intent(Intent.ACTION_VIEW, url)); }
                catch (ActivityNotFoundException ignored) { }
            }
            return true;
        }

    }

    @Override
    protected void onResume() {
        super.onResume();
        browser.onResume();
    }

    @Override
    protected void onPause() {
        browser.onPause();
        super.onPause();
    }

    @Override
    public void onBackPressed() {
        if (browser.canGoBack()) browser.goBack();
        else editAddress(false);
    }

    @Override
    protected void onDestroy() {
        setContentView(new View(this));
        browser.destroy();
        super.onDestroy();
    }
}

package dev.tabletdashboard.kiosk;

import android.Manifest;
import android.app.Activity;
import android.app.AlertDialog;
import android.content.ActivityNotFoundException;
import android.content.ClipData;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.graphics.Insets;
import android.net.Uri;
import android.os.BadParcelableException;
import android.os.Build;
import android.os.Bundle;
import android.os.Parcelable;
import android.text.InputType;
import android.view.View;
import android.view.WindowInsets;
import android.view.WindowManager;
import android.webkit.PermissionRequest;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebMessage;
import android.webkit.WebMessagePort;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.EditText;
import android.widget.FrameLayout;

import java.io.IOException;
import java.net.URI;
import java.net.URISyntaxException;
import java.util.Arrays;
import java.util.Locale;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

public final class MainActivity extends Activity {
    private static final String CHATGPT_PACKAGE = "com.openai.chatgpt";
    private static final String URL_SETTING = "dashboard_url";
    private static final String AUDIO_CAPTURE = PermissionRequest.RESOURCE_AUDIO_CAPTURE;
    private static final int MICROPHONE_PERMISSION = 1;
    private static final int CHOOSE_FILE = 2;
    private static final int MAX_RESPONSE_LENGTH = 128 * 1024;
    private final ExecutorService imageReader = Executors.newSingleThreadExecutor();

    private SharedPreferences settings;
    private WebView browser;
    private volatile Uri dashboardOrigin;
    private volatile SharedVisual sharedVisual;
    private int imageGeneration;
    private String pendingVisual;
    private String pendingResponse;
    private WebMessagePort voicePort;
    private boolean voiceReady;
    private ValueCallback<Uri[]> filePicker;
    private PermissionRequest pendingMicrophone;
    private boolean foreground;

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
        browser.setWebChromeClient(new DashboardPermissions());
        setContentView(browser);

        String address = settings.getString(URL_SETTING, "");
        if (originOf(address) == null) editAddress(true);
        else loadDashboard(address);
        receiveShare(getIntent());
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
        closeVoicePort();
        denyMicrophone();
        Uri nextOrigin = originOf(address);
        if (dashboardOrigin != null && !dashboardOrigin.equals(nextOrigin)) {
            sharedVisual = null;
            pendingVisual = null;
            pendingResponse = null;
            imageGeneration++;
        }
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

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        receiveShare(intent);
    }

    private void receiveShare(Intent intent) {
        if (!Intent.ACTION_SEND.equals(intent.getAction())) return;
        String type = intent.getType();
        if (type != null && type.startsWith("text/")) {
            CharSequence text = sharedText(intent);
            pendingResponse = text != null && text.length() <= MAX_RESPONSE_LENGTH ? "response:" + text : "response-unavailable";
            sendPendingContent();
        } else if (type != null && type.startsWith("image/")) receiveVisual(intent);
    }

    private static CharSequence sharedText(Intent intent) {
        try {
            CharSequence extra = intent.getCharSequenceExtra(Intent.EXTRA_TEXT);
            if (extra != null) return extra;
            ClipData clip = intent.getClipData();
            return clip != null && clip.getItemCount() > 0 ? clip.getItemAt(0).getText() : null;
        } catch (BadParcelableException | ClassCastException e) {
            return null;
        }
    }

    private void receiveVisual(Intent intent) {
        Uri source = sharedUri(intent);
        int generation = ++imageGeneration;
        imageReader.execute(() -> {
            SharedVisual image;
            try { image = SharedVisual.read(getContentResolver(), source); }
            catch (IOException | IllegalArgumentException | SecurityException e) { image = null; }
            SharedVisual loaded = image;
            runOnUiThread(() -> {
                if (generation != imageGeneration) return;
                if (loaded != null) sharedVisual = loaded;
                pendingVisual = loaded == null ? "visual-unavailable" : "visual:" + loaded.path;
                sendPendingContent();
            });
        });
    }

    private static Uri sharedUri(Intent intent) {
        try {
            Parcelable stream = intent.getParcelableExtra(Intent.EXTRA_STREAM);
            if (stream instanceof Uri) return (Uri) stream;
            ClipData clip = intent.getClipData();
            return clip != null && clip.getItemCount() > 0 ? clip.getItemAt(0).getUri() : null;
        } catch (BadParcelableException e) {
            return null;
        }
    }

    private void sendPendingContent() {
        if (!voiceReady) return;
        if (pendingVisual != null) {
            voicePort.postMessage(new WebMessage(pendingVisual));
            pendingVisual = null;
        }
        if (pendingResponse != null) {
            voicePort.postMessage(new WebMessage(pendingResponse));
            pendingResponse = null;
        }
    }

    private final class DashboardClient extends WebViewClient {
        @Override
        public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
            String path = request.getUrl().getPath();
            if (isDashboard(request.getUrl().toString()) && path != null && path.startsWith(SharedVisual.PREFIX)) {
                return SharedVisual.respond(sharedVisual, path);
            }
            return null;
        }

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

        @Override
        public void onPageStarted(WebView view, String url, android.graphics.Bitmap icon) {
            closeVoicePort();
            denyMicrophone();
        }

        @Override
        public void onPageFinished(WebView view, String url) {
            if (!isDashboard(url) || !url.equals(view.getUrl())) return;
            closeVoicePort();
            WebMessagePort[] ports = view.createWebMessageChannel();
            voicePort = ports[0];
            voicePort.setWebMessageCallback(new WebMessagePort.WebMessageCallback() {
                @Override
                public void onMessage(WebMessagePort port, WebMessage message) {
                    if (voicePort != port || !isDashboard(browser.getUrl())) return;
                    if ("ready".equals(message.getData())) {
                        voiceReady = true;
                        sendPendingContent();
                    } else if (foreground && "open-chatgpt".equals(message.getData())) {
                        port.postMessage(new WebMessage(openChatGPT() ? "opened" : "unavailable"));
                    }
                }
            });
            view.postWebMessage(new WebMessage("tablet-dashboard-voice", new WebMessagePort[]{ports[1]}), dashboardOrigin);
        }
    }

    private boolean openChatGPT() {
        PackageManager packages = getPackageManager();
        Intent assist = new Intent(Intent.ACTION_ASSIST).setPackage(CHATGPT_PACKAGE);
        if (assist.resolveActivity(packages) != null && startChatGPT(assist)) return true;
        Intent launcher = packages.getLaunchIntentForPackage(CHATGPT_PACKAGE);
        return launcher != null && startChatGPT(launcher);
    }

    private boolean startChatGPT(Intent intent) {
        try {
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            if (Build.VERSION.SDK_INT >= 32 && (isInMultiWindowMode() || getResources().getConfiguration().screenWidthDp >= 720)) {
                intent.addFlags(Intent.FLAG_ACTIVITY_LAUNCH_ADJACENT);
            }
            startActivity(intent);
            return true;
        } catch (ActivityNotFoundException | SecurityException e) {
            return false;
        }
    }

    private final class DashboardPermissions extends WebChromeClient {
        @Override
        public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> callback, FileChooserParams params) {
            if (!isDashboard(view.getUrl())) return false;
            if (filePicker != null) filePicker.onReceiveValue(null);
            filePicker = callback;
            try { startActivityForResult(params.createIntent(), CHOOSE_FILE); }
            catch (ActivityNotFoundException e) { finishFilePicker(null); }
            return true;
        }

        @Override
        public void onPermissionRequest(PermissionRequest request) {
            runOnUiThread(() -> {
                if (!foreground || !isDashboard(request.getOrigin().toString()) || !isDashboard(browser.getUrl())
                        || !Arrays.asList(request.getResources()).contains(AUDIO_CAPTURE)) {
                    request.deny();
                } else if (checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED) {
                    request.grant(new String[]{AUDIO_CAPTURE});
                } else if (pendingMicrophone != null) {
                    request.deny();
                } else {
                    pendingMicrophone = request;
                    requestPermissions(new String[]{Manifest.permission.RECORD_AUDIO}, MICROPHONE_PERMISSION);
                }
            });
        }

        @Override
        public void onPermissionRequestCanceled(PermissionRequest request) {
            if (pendingMicrophone == request) pendingMicrophone = null;
        }
    }

    @Override
    public void onRequestPermissionsResult(int code, String[] permissions, int[] results) {
        super.onRequestPermissionsResult(code, permissions, results);
        if (code != MICROPHONE_PERMISSION || pendingMicrophone == null) return;
        PermissionRequest request = pendingMicrophone;
        pendingMicrophone = null;
        if (results.length > 0 && results[0] == PackageManager.PERMISSION_GRANTED
                && isDashboard(request.getOrigin().toString()) && isDashboard(browser.getUrl())) {
            request.grant(new String[]{AUDIO_CAPTURE});
        } else request.deny();
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        super.onActivityResult(requestCode, resultCode, data);
        if (requestCode == CHOOSE_FILE) finishFilePicker(WebChromeClient.FileChooserParams.parseResult(resultCode, data));
    }

    private void finishFilePicker(Uri[] files) {
        ValueCallback<Uri[]> callback = filePicker;
        filePicker = null;
        if (callback != null) {
            Uri[] selected = files == null ? null : Arrays.stream(files)
                    .filter(uri -> uri != null && "content".equals(uri.getScheme())).toArray(Uri[]::new);
            callback.onReceiveValue(selected != null && selected.length > 0 ? selected : null);
        }
    }

    private void denyMicrophone() {
        if (pendingMicrophone != null) {
            pendingMicrophone.deny();
            pendingMicrophone = null;
        }
    }

    private void closeVoicePort() {
        voiceReady = false;
        if (voicePort != null) {
            voicePort.close();
            voicePort = null;
        }
    }

    @Override
    protected void onResume() {
        super.onResume();
        foreground = true;
        browser.onResume();
    }

    @Override
    protected void onPause() {
        foreground = false;
        if (pendingMicrophone == null) browser.evaluateJavascript("window.dispatchEvent(new Event('tablet-dashboard-hidden'))", null);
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
        imageGeneration++;
        imageReader.shutdownNow();
        finishFilePicker(null);
        denyMicrophone();
        closeVoicePort();
        setContentView(new View(this));
        browser.destroy();
        super.onDestroy();
    }
}

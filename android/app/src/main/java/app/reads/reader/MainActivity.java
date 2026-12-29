package app.reads.reader;

import android.annotation.SuppressLint;
import android.app.Activity;
import android.content.ClipData;
import android.content.Intent;
import android.content.SharedPreferences;
import android.database.Cursor;
import android.graphics.Color;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.provider.OpenableColumns;
import android.util.Base64;
import android.view.ViewGroup;
import android.view.WindowInsets;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Toast;

import org.json.JSONObject;

import java.io.BufferedInputStream;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.Locale;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.zip.ZipEntry;
import java.util.zip.ZipInputStream;

public class MainActivity extends Activity {

    private static final String APP_HOST = "reads.local";
    private static final int FILE_CHOOSER_REQUEST_CODE = 1001;
    private static final String PREFS_NAME = "reads_ota_prefs";
    private static final String KEY_BUNDLE_VERSION = "bundle_version";
    private static final String OTA_MANIFEST_URL =
            "https://raw.githubusercontent.com/aryanspaceconnect/reads/main/updates/latest.json";

    private WebView webView;
    private ValueCallback<Uri[]> filePathCallback;
    private boolean pageReady = false;
    private Uri pendingPdfUri = null;
    private File otaDir;
    private final ExecutorService ioExecutor = Executors.newSingleThreadExecutor();

    @SuppressLint("SetJavaScriptEnabled")
    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);

        otaDir = new File(getFilesDir(), "www_update");

        int bgColor = Color.parseColor("#121210");
        getWindow().getDecorView().setBackgroundColor(bgColor);
        getWindow().setStatusBarColor(bgColor);
        getWindow().setNavigationBarColor(bgColor);

        webView = new WebView(this);
        webView.setLayoutParams(new ViewGroup.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT
        ));
        webView.setBackgroundColor(bgColor);
        webView.setOverScrollMode(WebView.OVER_SCROLL_NEVER);
        webView.setVerticalScrollBarEnabled(false);
        webView.setHorizontalScrollBarEnabled(false);

        webView.setOnApplyWindowInsetsListener((view, insets) -> {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                android.graphics.Insets bars = insets.getInsets(WindowInsets.Type.systemBars());
                view.setPadding(bars.left, bars.top, bars.right, bars.bottom);
            } else {
                view.setPadding(
                        insets.getSystemWindowInsetLeft(),
                        insets.getSystemWindowInsetTop(),
                        insets.getSystemWindowInsetRight(),
                        insets.getSystemWindowInsetBottom()
                );
            }
            return insets;
        });

        setContentView(webView);

        WebSettings settings = webView.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setDatabaseEnabled(true);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(true);
        settings.setUseWideViewPort(true);
        settings.setLoadWithOverviewMode(true);
        settings.setMediaPlaybackRequiresUserGesture(false);
        settings.setCacheMode(WebSettings.LOAD_DEFAULT);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        settings.setSupportZoom(false);
        settings.setBuiltInZoomControls(false);
        settings.setDisplayZoomControls(false);
        settings.setTextZoom(100);

        webView.setWebViewClient(new WebViewClient() {
            @Override
            public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                Uri url = request.getUrl();
                if ("https".equals(url.getScheme()) && APP_HOST.equals(url.getHost())) {
                    return serveAsset(url.getPath() != null ? url.getPath() : "/");
                }
                return null;
            }

            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                Uri url = request.getUrl();
                if ("https".equals(url.getScheme()) && APP_HOST.equals(url.getHost())) {
                    return false;
                }
                if ("https".equals(url.getScheme()) || "http".equals(url.getScheme())) {
                    try {
                        startActivity(new Intent(Intent.ACTION_VIEW, url));
                    } catch (Exception ignored) {
                    }
                }
                return true;
            }

            @Override
            public void onPageFinished(WebView view, String url) {
                super.onPageFinished(view, url);
                pageReady = true;
                if (pendingPdfUri != null) {
                    Uri uri = pendingPdfUri;
                    pendingPdfUri = null;
                    dispatchIncomingPdf(uri);
                }
            }
        });

        webView.setWebChromeClient(new WebChromeClient() {
            @Override
            public boolean onShowFileChooser(
                    WebView webView,
                    ValueCallback<Uri[]> callback,
                    FileChooserParams params
            ) {
                if (filePathCallback != null) {
                    filePathCallback.onReceiveValue(null);
                }
                filePathCallback = callback;

                Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT);
                intent.addCategory(Intent.CATEGORY_OPENABLE);
                intent.setType("*/*");
                intent.putExtra(Intent.EXTRA_MIME_TYPES, new String[]{
                        "application/pdf",
                        "text/markdown",
                        "text/x-markdown",
                        "text/plain",
                        "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
                });
                try {
                    startActivityForResult(intent, FILE_CHOOSER_REQUEST_CODE);
                    return true;
                } catch (Exception e) {
                    Intent fallback = new Intent(Intent.ACTION_GET_CONTENT);
                    fallback.addCategory(Intent.CATEGORY_OPENABLE);
                    fallback.setType("*/*");
                    try {
                        startActivityForResult(fallback, FILE_CHOOSER_REQUEST_CODE);
                        return true;
                    } catch (Exception e2) {
                        filePathCallback = null;
                        callback.onReceiveValue(null);
                        return false;
                    }
                }
            }
        });

        Uri initialPdf = extractPdfUri(getIntent());
        if (initialPdf != null) {
            pendingPdfUri = initialPdf;
        }

        webView.loadUrl("https://" + APP_HOST + "/");
        checkForOtaUpdate();
    }

    /**
     * Fast-forward web bundle updates from GitHub without re-downloading the APK.
     * Runs silently in the background; never blocks offline startup.
     */
    private void checkForOtaUpdate() {
        ioExecutor.execute(() -> {
            try {
                int currentVersion = getInstalledBundleVersion();
                String manifestJson = fetchText(OTA_MANIFEST_URL, 6000);
                if (manifestJson == null) return;
                JSONObject manifest = new JSONObject(manifestJson);
                int remoteVersion = manifest.optInt("versionCode", 0);
                String zipUrl = manifest.optString("bundleUrl", "");
                if (remoteVersion <= currentVersion || zipUrl.isEmpty()) return;
                if (!zipUrl.startsWith("https://")) return;

                File tmpDir = new File(getFilesDir(), "www_update_tmp");
                deleteRecursive(tmpDir);
                if (!tmpDir.mkdirs()) return;

                HttpURLConnection conn = (HttpURLConnection) new URL(zipUrl).openConnection();
                conn.setConnectTimeout(8000);
                conn.setReadTimeout(20000);
                conn.setInstanceFollowRedirects(true);
                if (conn.getResponseCode() != HttpURLConnection.HTTP_OK) {
                    deleteRecursive(tmpDir);
                    return;
                }

                String canonicalRoot = tmpDir.getCanonicalPath() + File.separator;
                try (ZipInputStream zis = new ZipInputStream(new BufferedInputStream(conn.getInputStream()))) {
                    ZipEntry entry;
                    byte[] buffer = new byte[8192];
                    while ((entry = zis.getNextEntry()) != null) {
                        File outFile = new File(tmpDir, entry.getName());
                        if (!outFile.getCanonicalPath().startsWith(canonicalRoot)) {
                            deleteRecursive(tmpDir);
                            return; // Protect against zip-slip
                        }
                        if (entry.isDirectory()) {
                            outFile.mkdirs();
                        } else {
                            File parent = outFile.getParentFile();
                            if (parent != null && !parent.exists()) parent.mkdirs();
                            try (FileOutputStream fos = new FileOutputStream(outFile)) {
                                int len;
                                while ((len = zis.read(buffer)) != -1) {
                                    fos.write(buffer, 0, len);
                                }
                            }
                        }
                        zis.closeEntry();
                    }
                } finally {
                    conn.disconnect();
                }

                File indexCheck = new File(tmpDir, "index.html");
                if (!indexCheck.exists() || indexCheck.length() == 0) {
                    deleteRecursive(tmpDir);
                    return;
                }

                File backupDir = new File(getFilesDir(), "www_update_old");
                deleteRecursive(backupDir);
                if (otaDir.exists()) {
                    otaDir.renameTo(backupDir);
                }
                if (tmpDir.renameTo(otaDir)) {
                    deleteRecursive(backupDir);
                    getSharedPreferences(PREFS_NAME, MODE_PRIVATE)
                            .edit()
                            .putInt(KEY_BUNDLE_VERSION, remoteVersion)
                            .apply();
                    String versionName = manifest.optString("versionName", "latest");
                    runOnUiThread(() -> {
                        if (!isDestroyed()) {
                            Toast.makeText(
                                    MainActivity.this,
                                    "Updated reads to " + versionName,
                                    Toast.LENGTH_SHORT
                            ).show();
                            webView.reload();
                        }
                    });
                } else {
                    if (backupDir.exists()) backupDir.renameTo(otaDir);
                    deleteRecursive(tmpDir);
                }
            } catch (Exception ignored) {
                // Silent offline fallback
            }
        });
    }

    private int getInstalledBundleVersion() {
        SharedPreferences prefs = getSharedPreferences(PREFS_NAME, MODE_PRIVATE);
        int saved = prefs.getInt(KEY_BUNDLE_VERSION, 0);
        int bundled = 0;
        try (InputStream in = getAssets().open("www/version.json")) {
            String text = readStreamText(in);
            bundled = new JSONObject(text).optInt("versionCode", 0);
        } catch (Exception ignored) {
        }
        return Math.max(saved, bundled);
    }

    private String fetchText(String urlStr, int timeoutMs) throws IOException {
        HttpURLConnection conn = (HttpURLConnection) new URL(urlStr).openConnection();
        conn.setConnectTimeout(timeoutMs);
        conn.setReadTimeout(timeoutMs);
        conn.setUseCaches(false);
        try {
            if (conn.getResponseCode() != HttpURLConnection.HTTP_OK) return null;
            try (InputStream in = conn.getInputStream()) {
                return readStreamText(in);
            }
        } finally {
            conn.disconnect();
        }
    }

    private String readStreamText(InputStream in) throws IOException {
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        byte[] buf = new byte[2048];
        int n;
        while ((n = in.read(buf)) != -1) {
            out.write(buf, 0, n);
        }
        return out.toString(StandardCharsets.UTF_8.name());
    }

    private void deleteRecursive(File file) {
        if (file == null || !file.exists()) return;
        if (file.isDirectory()) {
            File[] children = file.listFiles();
            if (children != null) {
                for (File child : children) {
                    deleteRecursive(child);
                }
            }
        }
        file.delete();
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        super.onActivityResult(requestCode, resultCode, data);
        if (requestCode != FILE_CHOOSER_REQUEST_CODE || filePathCallback == null) {
            return;
        }
        ValueCallback<Uri[]> callback = filePathCallback;
        filePathCallback = null;

        if (resultCode != RESULT_OK || data == null) {
            callback.onReceiveValue(null);
            return;
        }

        ClipData clip = data.getClipData();
        if (clip != null && clip.getItemCount() > 0) {
            Uri[] uris = new Uri[clip.getItemCount()];
            for (int i = 0; i < clip.getItemCount(); i++) {
                uris[i] = clip.getItemAt(i).getUri();
            }
            callback.onReceiveValue(uris);
        } else if (data.getData() != null) {
            callback.onReceiveValue(new Uri[]{data.getData()});
        } else {
            callback.onReceiveValue(null);
        }
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        Uri uri = extractPdfUri(intent);
        if (uri != null) {
            if (pageReady) {
                dispatchIncomingPdf(uri);
            } else {
                pendingPdfUri = uri;
            }
        }
    }

    @SuppressWarnings("deprecation")
    @Override
    public void onBackPressed() {
        webView.evaluateJavascript(
                "(function(){return !!(window.__readsHandleBack && window.__readsHandleBack());})()",
                result -> {
                    if (!"true".equals(result)) {
                        MainActivity.super.onBackPressed();
                    }
                }
        );
    }

    @Override
    protected void onDestroy() {
        ioExecutor.shutdownNow();
        if (webView != null) {
            webView.destroy();
        }
        super.onDestroy();
    }

    private Uri extractPdfUri(Intent intent) {
        if (intent == null) return null;
        String action = intent.getAction();
        if (Intent.ACTION_VIEW.equals(action)) {
            return intent.getData();
        } else if (Intent.ACTION_SEND.equals(action)) {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                return intent.getParcelableExtra(Intent.EXTRA_STREAM, Uri.class);
            } else {
                return intent.getParcelableExtra(Intent.EXTRA_STREAM);
            }
        }
        return null;
    }

    private String resolveDisplayName(Uri uri) {
        try (Cursor cursor = getContentResolver().query(
                uri, new String[]{OpenableColumns.DISPLAY_NAME}, null, null, null)) {
            if (cursor != null && cursor.moveToFirst()) {
                int idx = cursor.getColumnIndex(OpenableColumns.DISPLAY_NAME);
                if (idx >= 0) {
                    String name = cursor.getString(idx);
                    if (name != null && !name.trim().isEmpty()) {
                        return name;
                    }
                }
            }
        } catch (Exception ignored) {
        }
        String last = uri.getLastPathSegment();
        if (last != null) {
            int slash = last.lastIndexOf('/');
            return slash >= 0 ? last.substring(slash + 1) : last;
        }
        return "document.pdf";
    }

    private void dispatchIncomingPdf(Uri uri) {
        String fileName = resolveDisplayName(uri);
        ioExecutor.execute(() -> {
            try (InputStream in = getContentResolver().openInputStream(uri)) {
                if (in == null) return;
                ByteArrayOutputStream out = new ByteArrayOutputStream();
                byte[] buf = new byte[8192];
                int n;
                while ((n = in.read(buf)) != -1) {
                    out.write(buf, 0, n);
                }
                String base64 = Base64.encodeToString(out.toByteArray(), Base64.NO_WRAP);
                String quotedName = JSONObject.quote(fileName);
                String js = "window.__readsOpenIncomingPdf && window.__readsOpenIncomingPdf("
                        + quotedName + ", '" + base64 + "');";
                runOnUiThread(() -> {
                    if (!isDestroyed()) {
                        webView.evaluateJavascript(js, null);
                    }
                });
            } catch (Exception ignored) {
            }
        });
    }

    private WebResourceResponse serveAsset(String rawPath) {
        String cleanPath = rawPath.replaceFirst("^/+", "");
        if (cleanPath.isEmpty()) cleanPath = "index.html";
        if (cleanPath.contains("..")) return null;

        // Serve OTA-updated web bundle first if present, falling back to bundled APK assets
        if (otaDir != null && otaDir.exists()) {
            File candidate = new File(otaDir, cleanPath);
            if (candidate.isFile()) {
                try {
                    return new WebResourceResponse(
                            guessMimeType(cleanPath),
                            "UTF-8",
                            new FileInputStream(candidate)
                    );
                } catch (IOException ignored) {
                }
            } else if (!cleanPath.contains(".")) {
                File spa = new File(otaDir, "index.html");
                if (spa.isFile()) {
                    try {
                        return new WebResourceResponse(
                                "text/html",
                                "UTF-8",
                                new FileInputStream(spa)
                        );
                    } catch (IOException ignored) {
                    }
                }
            }
        }

        String assetPath = "www/" + cleanPath;
        try {
            InputStream stream = getAssets().open(assetPath);
            return new WebResourceResponse(guessMimeType(cleanPath), "UTF-8", stream);
        } catch (IOException e) {
            if (!cleanPath.contains(".")) {
                try {
                    InputStream stream = getAssets().open("www/index.html");
                    return new WebResourceResponse("text/html", "UTF-8", stream);
                } catch (IOException ignored) {
                    return null;
                }
            }
            return null;
        }
    }

    private String guessMimeType(String path) {
        int dot = path.lastIndexOf('.');
        String ext = dot >= 0 ? path.substring(dot + 1).toLowerCase(Locale.US) : "";
        switch (ext) {
            case "html":
                return "text/html";
            case "js":
            case "mjs":
                return "application/javascript";
            case "css":
                return "text/css";
            case "json":
                return "application/json";
            case "svg":
                return "image/svg+xml";
            case "png":
                return "image/png";
            case "jpg":
            case "jpeg":
                return "image/jpeg";
            case "webp":
                return "image/webp";
            case "woff2":
                return "font/woff2";
            case "woff":
                return "font/woff";
            case "ttf":
                return "font/ttf";
            case "wasm":
                return "application/wasm";
            default:
                return "application/octet-stream";
        }
    }
}

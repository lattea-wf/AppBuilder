package {{PACKAGE_NAME}};

import android.annotation.SuppressLint;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.text.TextUtils;
import android.view.MotionEvent;
import android.view.ScaleGestureDetector;
import android.view.View;
import android.view.ViewGroup;
import android.webkit.CookieManager;
import android.webkit.PermissionRequest;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.ImageView;
import android.widget.Toast;

import androidx.activity.OnBackPressedCallback;
import androidx.activity.result.ActivityResultLauncher;
import androidx.activity.result.contract.ActivityResultContracts;
import androidx.annotation.NonNull;
import androidx.annotation.Nullable;
import androidx.appcompat.app.AppCompatActivity;
import androidx.swiperefreshlayout.widget.SwipeRefreshLayout;
import androidx.webkit.WebSettingsCompat;
import androidx.webkit.WebViewFeature;

import java.io.ByteArrayInputStream;
import java.util.ArrayList;
import java.util.List;

/**
 * WebView 容器主界面。
 *
 * 安全与兼容策略严格遵循《基于 WebView 的网站转 APK 桌面程序设计方案 v2.0》：
 * - 2.1 基础 WebView 配置（JS/DOM Storage/文件访问/SafeBrowsing/混合内容/媒体自动播放）
 * - 2.2 域名白名单
 * - 2.4 权限策略
 * - 2.5 返回键与生命周期、内存泄漏防护
 * - 2.7 Cookie、离线缓存、远程调试、崩溃恢复
 * - 第 9 章 下拉刷新 / 强制缩放 / 仅 HTTPS / 文本选择
 * - 第 10 章 退出提示 / 缓存模式 / 启动画面
 */
public class MainActivity extends AppCompatActivity {

    private static final String STATE_URL = "webview_last_url";

    private WebView webView;
    private SwipeRefreshLayout swipe;
    private ImageView splash;
    private View splashLayer;
    private boolean splashDismissed = false;
    private boolean exited = false;

    /** 强制缩放：缩放倍率上下限 */
    private static final float FORCE_ZOOM_MIN = 0.25f;
    private static final float FORCE_ZOOM_MAX = 5.0f;

    /** 强制缩放：当前倍率（1.0 为原始大小） */
    private float forceZoomLevel = 1.0f;
    /** 强制缩放：是否已弹过「再次操作强制缩放网页」提示（第一次手势只提示不缩放） */
    private boolean forceZoomActivated = false;
    /** 强制缩放：手势检测器 */
    private ScaleGestureDetector forceZoomDetector;

    private ValueCallback<Uri[]> filePathCallback;
    private ActivityResultLauncher<Intent> fileChooserLauncher;

    /** 目标站点主机名，用于白名单为空时的兜底校验 */
    private String targetHost = "";

    @SuppressLint("SetJavaScriptEnabled")
    @Override
    protected void onCreate(@Nullable Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);

        // 横竖屏策略：默认锁定竖屏；开启「横竖屏自动适应」时跟随设备旋转。
        // Activity 的 configChanges 已包含 orientation|screenSize，旋转不会重建页面。
        if (!Config.ALLOW_ROTATION) {
            setRequestedOrientation(android.content.pm.ActivityInfo.SCREEN_ORIENTATION_PORTRAIT);
        }

        setContentView(R.layout.activity_main);

        webView = findViewById(R.id.webview);
        swipe = findViewById(R.id.swipe);
        splash = findViewById(R.id.splash);
        splashLayer = findViewById(R.id.splash_layer);

        try {
            Uri tu = Uri.parse(Config.TARGET_URL);
            targetHost = tu.getHost() == null ? "" : tu.getHost().toLowerCase();
        } catch (Exception ignored) {
            targetHost = "";
        }

        // 下拉刷新（方案第 9 章）
        swipe.setEnabled(Config.PULL_TO_REFRESH);
        swipe.setOnRefreshListener(() -> {
            if (webView != null) webView.reload();
        });

        setupFileChooser();
        setupBackPressed();
        initWebView();

        String startUrl = Config.TARGET_URL;
        if (savedInstanceState != null) {
            String saved = savedInstanceState.getString(STATE_URL);
            if (!TextUtils.isEmpty(saved)) startUrl = saved;
        }
        webView.loadUrl(startUrl);

        // 启动画面：创建后立即开始计时，到点整层（白色等待背景 + 网页图标）一起淡出。
        // 计时完全不依赖网页加载结果，因此白底与图标必定同时消失。
        if (!Config.SPLASH_ENABLED || splashLayer == null) {
            if (splashLayer != null) splashLayer.setVisibility(View.GONE);
            splashDismissed = true;
        } else {
            scheduleSplashDismiss();
        }
    }

    /**
     * WebView 初始化，对应方案 2.1 / 5.1 全部安全配置项。
     */
    private void initWebView() {
        WebSettings s = webView.getSettings();

        // 核心功能
        s.setJavaScriptEnabled(Config.JS_ENABLED);
        s.setDomStorageEnabled(true);
        s.setDatabaseEnabled(true);

        // 禁用本地文件访问，防止网页读取设备文件系统
        s.setAllowFileAccess(Config.ALLOW_FILE_ACCESS);
        s.setAllowContentAccess(false);
        s.setAllowFileAccessFromFileURLs(false);
        s.setAllowUniversalAccessFromFileURLs(false);

        // 混合内容策略：默认强制禁止 HTTPS 页面加载 HTTP 资源。
        // WebSettings.setMixedContentMode 自 API 21 起为原生接口，
        // androidx.webkit 的 WebSettingsCompat 并未提供该方法的兼容封装，因此直接调用原生 API。
        s.setMixedContentMode(Config.MIXED_CONTENT_NEVER
                ? WebSettings.MIXED_CONTENT_NEVER_ALLOW
                : WebSettings.MIXED_CONTENT_COMPATIBILITY_MODE);

        // SafeBrowsing 安全浏览
        if (WebViewFeature.isFeatureSupported(WebViewFeature.SAFE_BROWSING_ENABLE)) {
            WebSettingsCompat.setSafeBrowsingEnabled(s, Config.SAFE_BROWSING);
        }

        // 禁止网页未经交互自动播放音视频
        s.setMediaPlaybackRequiresUserGesture(!Config.MEDIA_AUTOPLAY);

        // 缩放控制
        if (Config.FORCE_ZOOM) {
            // 强制缩放由本类自行实现（CSS zoom + 手势检测），完全绕开 WebView
            // 内置缩放的下限约束——WebView 的 minScale 由「内容宽度 ÷ 设备宽度」
            // 决定，页面写的 minimum-scale 会被它钳制，所以内置缩放物理上缩不下去。
            // 这里关掉内置缩放，避免两套缩放互相打架。
            s.setSupportZoom(false);
            s.setBuiltInZoomControls(false);
            s.setDisplayZoomControls(false);
            s.setUseWideViewPort(true);
            s.setLoadWithOverviewMode(true);
            installForceZoom();
        } else {
            s.setSupportZoom(Config.ZOOM_ENABLED);
            s.setBuiltInZoomControls(Config.ZOOM_ENABLED);
            s.setDisplayZoomControls(false);
            s.setUseWideViewPort(true);
            s.setLoadWithOverviewMode(true);
        }

        // 缓存模式：0 无 / 1 默认 / 2 高
        switch (Config.CACHE_MODE) {
            case 0:
                s.setCacheMode(WebSettings.LOAD_NO_CACHE);
                break;
            case 2:
                s.setCacheMode(WebSettings.LOAD_CACHE_ELSE_NETWORK);
                break;
            default:
                s.setCacheMode(WebSettings.LOAD_DEFAULT);
                break;
        }

        // User-Agent 覆盖
        if (!TextUtils.isEmpty(Config.USER_AGENT)) {
            s.setUserAgentString(Config.USER_AGENT);
        }

        // Cookie / Session 管理
        CookieManager cm = CookieManager.getInstance();
        cm.setAcceptCookie(true);
        cm.setAcceptThirdPartyCookies(webView, true);

        // 文本选择
        webView.setLongClickable(Config.TEXT_SELECTION);

        // 远程调试仅对 Debug 构建开启
        if ((getApplicationInfo().flags & android.content.pm.ApplicationInfo.FLAG_DEBUGGABLE) != 0) {
            WebView.setWebContentsDebuggingEnabled(true);
        }

        webView.setWebViewClient(new Client());
        webView.setWebChromeClient(new Chrome());
    }

    /**
     * 强制缩放：CSS zoom + 双指手势自行计算倍率。
     * 不依赖 WebView 内置缩放，因此既可放大也可缩小（0.25x - 5x 连续可调）。
     * 第一次双指手势只弹提示「再次操作强制缩放网页」，不产生缩放。
     */
    private void installForceZoom() {
        forceZoomDetector = new ScaleGestureDetector(this,
                new ScaleGestureDetector.SimpleOnScaleGestureListener() {
                    @Override
                    public boolean onScale(ScaleGestureDetector detector) {
                        float factor = detector.getScaleFactor();
                        if (factor <= 0f) return true;
                        float next = forceZoomLevel * factor;
                        next = Math.max(FORCE_ZOOM_MIN, Math.min(FORCE_ZOOM_MAX, next));
                        if (Math.abs(next - forceZoomLevel) > 0.001f) {
                            forceZoomLevel = next;
                            applyForceZoom();
                        }
                        return true;
                    }
                });

        webView.setOnTouchListener(new View.OnTouchListener() {
            @Override
            public boolean onTouch(View v, MotionEvent event) {
                if (event.getPointerCount() >= 2) {
                    if (!forceZoomActivated) {
                        // 第一次双指手势：只提示，不缩放
                        if (event.getActionMasked() == MotionEvent.ACTION_POINTER_DOWN) {
                            forceZoomActivated = true;
                            Toast.makeText(MainActivity.this,
                                    "再次操作强制缩放网页", Toast.LENGTH_SHORT).show();
                        }
                        return true;
                    }
                    forceZoomDetector.onTouchEvent(event);
                    return true;
                }
                // 单指事件交还 WebView，保证滚动、点击、长按正常
                return false;
            }
        });
    }

    /** 把当前倍率写到页面 CSS zoom 上，实现真实的放大与缩小 */
    private void applyForceZoom() {
        if (webView == null) return;
        String js = "(function(){try{"
                + "document.body.style.zoom='" + forceZoomLevel + "';"
                + "document.documentElement.style.zoom='" + forceZoomLevel + "';"
                + "}catch(e){}})();";
        webView.evaluateJavascript(js, null);
    }

    // ------------------------------------------------------------------
    // 域名白名单（方案 2.2）
    // ------------------------------------------------------------------

    private boolean isAllowedHost(String host) {
        if (TextUtils.isEmpty(host)) return false;
        String h = host.toLowerCase();
        if (Config.DOMAIN_WHITELIST == null || Config.DOMAIN_WHITELIST.length == 0) {
            return h.equals(targetHost);
        }
        for (String d : Config.DOMAIN_WHITELIST) {
            if (d == null) continue;
            if (d.startsWith("*.")) {
                String base = d.substring(2).toLowerCase();
                if (h.equals(base) || h.endsWith("." + base)) return true;
            } else if (h.equals(d.toLowerCase())) {
                return true;
            }
        }
        return false;
    }

    /** 返回 true 表示已拦截，不再交给 WebView 加载 */
    private boolean handleUrl(String url) {
        if (TextUtils.isEmpty(url)) return true;

        if (url.startsWith("about:") || url.startsWith("javascript:")
                || url.startsWith("data:") || url.startsWith("blob:")) {
            return false;
        }

        if (url.startsWith("file://")) {
            // 未开启本地文件访问时一律拦截（方案 5.1）
            return !Config.ALLOW_FILE_ACCESS;
        }

        Uri uri;
        try {
            uri = Uri.parse(url);
        } catch (Exception e) {
            return true;
        }
        String scheme = uri.getScheme();
        if (scheme == null) return false;

        // 非 http/https 交由系统处理（tel、mailto、market 等）
        if (!"http".equalsIgnoreCase(scheme) && !"https".equalsIgnoreCase(scheme)) {
            try {
                startActivity(new Intent(Intent.ACTION_VIEW, uri));
            } catch (Exception ignored) {
                // 无匹配应用时静默忽略
            }
            return true;
        }

        // 仅 HTTPS 内容（方案第 9 章）
        if (Config.HTTPS_ONLY && "http".equalsIgnoreCase(scheme)) {
            return true;
        }

        if (isAllowedHost(uri.getHost())) return false;

        // 非白名单域名
        if (Config.EXTERNAL_OPEN_BROWSER) {
            try {
                startActivity(new Intent(Intent.ACTION_VIEW, uri));
            } catch (Exception e) {
                Toast.makeText(this, "无法打开外部链接", Toast.LENGTH_SHORT).show();
            }
        }
        return true;
    }

    // ------------------------------------------------------------------
    // WebViewClient
    // ------------------------------------------------------------------

    private class Client extends WebViewClient {
        @Override
        public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
            return handleUrl(request.getUrl().toString());
        }

        @Override
        @SuppressWarnings("deprecation")
        public boolean shouldOverrideUrlLoading(WebView view, String url) {
            return handleUrl(url);
        }

        @Override
        public void onPageFinished(WebView view, String url) {
            super.onPageFinished(view, url);
            if (swipe != null) swipe.setRefreshing(false);
            injectCustom();
            // 启动画面淡出由 onCreate 的计时器独立驱动，这里不参与，
            // 避免「网页加载慢 → 白底和图标久留」或「白底先没、图标还在」。
        }

        @Override
        public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
            super.onReceivedError(view, request, error);
            if (request.isForMainFrame()) {
                if (swipe != null) swipe.setRefreshing(false);
            }
        }

        @Override
        public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
            // 仅 HTTPS 模式：拦截所有 http 子资源
            if (Config.HTTPS_ONLY) {
                String sc = request.getUrl().getScheme();
                if ("http".equalsIgnoreCase(sc)) {
                    return new WebResourceResponse(
                            "text/plain", "utf-8", new ByteArrayInputStream(new byte[0]));
                }
            }
            return null;
        }

        @Override
        public boolean onRenderProcessGone(WebView view, RenderProcessGoneDetail detail) {
            // 崩溃恢复（方案 2.7）：移除并销毁旧实例，重建 Activity
            try {
                if (view != null) {
                    ViewGroup parent = (ViewGroup) view.getParent();
                    if (parent != null) parent.removeView(view);
                    view.destroy();
                }
            } catch (Exception ignored) {
                // 忽略销毁异常
            }
            new Handler(Looper.getMainLooper()).postDelayed(new Runnable() {
                @Override
                public void run() {
                    if (!isFinishing() && !isDestroyed()) recreate();
                }
            }, 300);
            return true;
        }
    }

    // ------------------------------------------------------------------
    // WebChromeClient：文件上传（方案 2.4）、权限请求、进度
    // ------------------------------------------------------------------

    private class Chrome extends WebChromeClient {
        @Override
        public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> callback,
                                         FileChooserParams params) {
            if (filePathCallback != null) {
                filePathCallback.onReceiveValue(null);
            }
            filePathCallback = callback;
            try {
                Intent intent = params.createIntent();
                fileChooserLauncher.launch(intent);
                return true;
            } catch (Exception e) {
                filePathCallback = null;
                return false;
            }
        }

        @Override
        public void onPermissionRequest(final PermissionRequest request) {
            // 仅授予 Manifest 中已声明且用户已授权的资源（方案 2.4）
            runOnUiThread(() -> {
                List<String> granted = new ArrayList<>();
                for (String r : request.getResources()) {
                    if (PermissionRequest.RESOURCE_VIDEO_CAPTURE.equals(r)
                            && hasPermission(android.Manifest.permission.CAMERA)) {
                        granted.add(r);
                    } else if (PermissionRequest.RESOURCE_AUDIO_CAPTURE.equals(r)
                            && hasPermission(android.Manifest.permission.RECORD_AUDIO)) {
                        granted.add(r);
                    }
                }
                if (granted.isEmpty()) {
                    request.deny();
                } else {
                    request.grant(granted.toArray(new String[0]));
                }
            });
        }

        @Override
        public void onProgressChanged(WebView view, int newProgress) {
            super.onProgressChanged(view, newProgress);
            if (newProgress >= 85 && swipe != null) {
                swipe.setRefreshing(false);
            }
        }
    }

    private boolean hasPermission(String perm) {
        return checkSelfPermission(perm) == PackageManager.PERMISSION_GRANTED;
    }

    private void setupFileChooser() {
        fileChooserLauncher = registerForActivityResult(
                new ActivityResultContracts.StartActivityForResult(),
                result -> {
                    if (filePathCallback == null) return;
                    Uri[] uris = null;
                    if (result.getResultCode() == RESULT_OK && result.getData() != null) {
                        uris = parseChooserResult(result.getData());
                    }
                    filePathCallback.onReceiveValue(uris);
                    filePathCallback = null;
                });
    }

    private Uri[] parseChooserResult(Intent data) {
        if (data.getClipData() != null) {
            int count = data.getClipData().getItemCount();
            Uri[] out = new Uri[count];
            for (int i = 0; i < count; i++) {
                out[i] = data.getClipData().getItemAt(i).getUri();
            }
            return out;
        }
        if (data.getData() != null) {
            return new Uri[]{data.getData()};
        }
        return null;
    }

    // ------------------------------------------------------------------
    // 返回键与退出提示（方案 2.5 / 第 10 章）
    // ------------------------------------------------------------------

    private void setupBackPressed() {
        getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) {
            @Override
            public void handleOnBackPressed() {
                if (webView != null && webView.canGoBack()) {
                    webView.goBack();
                    return;
                }
                if (exited) return;
                exited = true;

                if (!TextUtils.isEmpty(Config.EXIT_TEXT)) {
                    Toast.makeText(MainActivity.this, Config.EXIT_TEXT, Toast.LENGTH_LONG).show();
                    new Handler(Looper.getMainLooper()).postDelayed(() -> finish(), 3000);
                } else {
                    finish();
                }
            }
        });
    }

    // ------------------------------------------------------------------
    // 启动画面淡出（方案第 10 章）
    // ------------------------------------------------------------------

    /**
     * 启动画面淡出：从调用时刻起计时，到点后整层（白色背景 + 图标）一起淡出。
     * 与网页是否加载完成无关，保证白底与图标同步消失。
     */
    private void scheduleSplashDismiss() {
        if (!Config.SPLASH_ENABLED || splashDismissed || splashLayer == null) return;
        splashDismissed = true;
        long delay = Math.max(0, Config.SPLASH_DURATION_MS);
        new Handler(Looper.getMainLooper()).postDelayed(() -> {
            if (isFinishing() || isDestroyed() || splashLayer == null) return;
            splashLayer.animate()
                    .alpha(0f)
                    .setDuration(300)
                    .withEndAction(() -> {
                        if (splashLayer != null) {
                            splashLayer.setVisibility(View.GONE);
                        }
                        if (splash != null) {
                            splash.setImageDrawable(null);
                        }
                    })
                    .start();
        }, delay);
    }

    // ------------------------------------------------------------------
    // 自定义 CSS / JS 注入（方案 3.3）
    // ------------------------------------------------------------------

    private void injectCustom() {
        if (webView == null) return;
        StringBuilder js = new StringBuilder();

        // 强制缩放：页面重新加载后 CSS zoom 会丢失，这里按当前倍率恢复
        if (Config.FORCE_ZOOM && Math.abs(forceZoomLevel - 1.0f) > 0.001f) {
            js.append("(function(){try{")
              .append("document.body.style.zoom='").append(forceZoomLevel).append("';")
              .append("document.documentElement.style.zoom='").append(forceZoomLevel).append("';")
              .append("}catch(e){}})();");
        }

        if (!TextUtils.isEmpty(Config.CUSTOM_CSS)) {
            js.append("(function(){try{var s=document.createElement('style');s.type='text/css';")
              .append("s.textContent=").append(Config.CUSTOM_CSS_LITERAL)
              .append(";document.head.appendChild(s);}catch(e){}})();");
        }
        if (!Config.TEXT_SELECTION) {
            js.append("(function(){try{var s=document.createElement('style');")
              .append("s.textContent='*{-webkit-user-select:none!important;")
              .append("user-select:none!important;}';document.head.appendChild(s);}catch(e){}})();");
        }
        if (!TextUtils.isEmpty(Config.CUSTOM_JS)) {
            js.append(Config.CUSTOM_JS);
        }

        if (js.length() > 0) {
            webView.evaluateJavascript(js.toString(), null);
        }
    }

    // ------------------------------------------------------------------
    // 生命周期（方案 2.5 / 内存泄漏防护）
    // ------------------------------------------------------------------

    @Override
    protected void onSaveInstanceState(@NonNull Bundle outState) {
        super.onSaveInstanceState(outState);
        if (webView != null && webView.getUrl() != null) {
            outState.putString(STATE_URL, webView.getUrl());
        }
    }

    @Override
    protected void onPause() {
        if (webView != null) webView.onPause();
        super.onPause();
    }

    @Override
    protected void onResume() {
        super.onResume();
        if (webView != null) webView.onResume();
    }

    @Override
    protected void onDestroy() {
        try {
            if (webView != null) {
                ViewGroup parent = (ViewGroup) webView.getParent();
                if (parent != null) parent.removeView(webView);
                webView.stopLoading();
                webView.setWebChromeClient(null);
                webView.setWebViewClient(null);
                webView.destroy();
                webView = null;
            }
        } catch (Exception ignored) {
            // 销毁过程异常不应阻塞退出
        }
        super.onDestroy();
    }
}

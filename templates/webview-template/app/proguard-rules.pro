# WebView 容器混淆规则
-keep class {{PACKAGE_NAME}}.** { *; }
-keepattributes *Annotation*
-keepclassmembers class * {
    @android.webkit.JavascriptInterface <methods>;
}
-dontwarn android.webkit.**

# Keep the JavaScript bridge methods called from the website
-keepclassmembers class edu.isufst.flowvia.MainActivity$WebBridge {
    @android.webkit.JavascriptInterface <methods>;
}

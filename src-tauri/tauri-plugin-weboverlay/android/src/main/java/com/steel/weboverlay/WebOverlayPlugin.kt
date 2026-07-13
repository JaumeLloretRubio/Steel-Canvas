package com.steel.weboverlay

import android.annotation.SuppressLint
import android.app.Activity
import android.view.ViewGroup
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.FrameLayout
import app.tauri.annotation.Command
import app.tauri.annotation.InvokeArg
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Invoke
import app.tauri.plugin.Plugin

@InvokeArg
class CreateArgs {
    lateinit var label: String
    lateinit var url: String
    var x: Float = 0f
    var y: Float = 0f
    var width: Float = 0f
    var height: Float = 0f
}

@InvokeArg
class ResizeArgs {
    lateinit var label: String
    var x: Float = 0f
    var y: Float = 0f
    var width: Float = 0f
    var height: Float = 0f
}

@InvokeArg
class LabelArgs {
    lateinit var label: String
}

@InvokeArg
class NavigateArgs {
    lateinit var label: String
    lateinit var url: String
}

/**
 * WebView nativa superpuesta a la WebView principal de Tauri.
 * Equivalente Android de los child webviews de desktop: inmune a
 * X-Frame-Options porque es un navegador real, no un iframe.
 *
 * Coordenadas: el frontend manda CSS px (= dp con initial-scale=1);
 * aquí se convierten a px físicos con la densidad de pantalla.
 */
@TauriPlugin
class WebOverlayPlugin(private val activity: Activity) : Plugin(activity) {
    private val views = HashMap<String, WebView>()

    private fun layoutParams(x: Float, y: Float, w: Float, h: Float): FrameLayout.LayoutParams {
        val d = activity.resources.displayMetrics.density
        val lp = FrameLayout.LayoutParams(
            (w * d).toInt().coerceAtLeast(1),
            (h * d).toInt().coerceAtLeast(1)
        )
        lp.leftMargin = (x * d).toInt()
        lp.topMargin = (y * d).toInt()
        return lp
    }

    private fun removeView(label: String) {
        views.remove(label)?.let { wv ->
            (wv.parent as? ViewGroup)?.removeView(wv)
            wv.destroy()
        }
    }

    @SuppressLint("SetJavaScriptEnabled")
    @Command
    fun create(invoke: Invoke) {
        val args = invoke.parseArgs(CreateArgs::class.java)
        activity.runOnUiThread {
            try {
                removeView(args.label)
                val wv = WebView(activity)
                wv.settings.javaScriptEnabled = true
                wv.settings.domStorageEnabled = true
                wv.settings.loadWithOverviewMode = true
                wv.settings.useWideViewPort = true
                wv.settings.builtInZoomControls = true
                wv.settings.displayZoomControls = false
                // Mantiene la navegación dentro del overlay (sin saltar a Chrome)
                wv.webViewClient = WebViewClient()
                val root = activity.findViewById<ViewGroup>(android.R.id.content)
                root.addView(wv, layoutParams(args.x, args.y, args.width, args.height))
                views[args.label] = wv
                wv.loadUrl(args.url)
                invoke.resolve()
            } catch (e: Exception) {
                invoke.reject(e.message ?: "create failed")
            }
        }
    }

    @Command
    fun resize(invoke: Invoke) {
        val args = invoke.parseArgs(ResizeArgs::class.java)
        activity.runOnUiThread {
            val wv = views[args.label]
            if (wv == null) {
                invoke.reject("Webview not found")
            } else {
                wv.layoutParams = layoutParams(args.x, args.y, args.width, args.height)
                invoke.resolve()
            }
        }
    }

    @Command
    fun destroy(invoke: Invoke) {
        val args = invoke.parseArgs(LabelArgs::class.java)
        activity.runOnUiThread {
            removeView(args.label)
            invoke.resolve()
        }
    }

    @Command
    fun navigate(invoke: Invoke) {
        val args = invoke.parseArgs(NavigateArgs::class.java)
        activity.runOnUiThread {
            val wv = views[args.label]
            if (wv == null) {
                invoke.reject("Webview not found")
            } else {
                wv.loadUrl(args.url)
                invoke.resolve()
            }
        }
    }
}

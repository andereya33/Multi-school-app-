package com.schools.app

import android.app.NotificationChannel
import android.app.NotificationManager
import android.os.Build
import android.os.Bundle
import io.flutter.embedding.android.FlutterActivity

class MainActivity : FlutterActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        createAlertChannel()
    }

    /// High importance, so push notifications show as a banner with sound.
    /// The id must match the Worker (worker/src/fcm.js) and the manifest.
    private fun createAlertChannel() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
        val channel = NotificationChannel(
            "school_alerts",
            "School App alerts",
            NotificationManager.IMPORTANCE_HIGH,
        ).apply {
            description = "Messages and notices from School App"
        }
        getSystemService(NotificationManager::class.java)
            .createNotificationChannel(channel)
    }
}

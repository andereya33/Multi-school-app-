import 'package:firebase_messaging/firebase_messaging.dart';
import 'package:shared_preferences/shared_preferences.dart';

import 'notification_service.dart';

/// Push topics a student's phone follows. Names match the Worker.
class StudentTopics {
  static const _key = 'student_topics';

  /// Follows exactly [names], dropping old ones (e.g. last year's class).
  static Future<void> follow(List<String> names) => _set(names);

  static Future<void> clear() => _set(const []);

  static Future<void> _set(List<String> names) async {
    if (!NotificationService.isSupported) return;
    try {
      final prefs = await SharedPreferences.getInstance();
      final old = prefs.getStringList(_key) ?? const <String>[];
      if (old.isEmpty && names.isEmpty) return;
      final messaging = FirebaseMessaging.instance;
      if (names.isNotEmpty) await messaging.requestPermission();
      for (final name in old) {
        if (!names.contains(name)) {
          await messaging.unsubscribeFromTopic('school_$name');
        }
      }
      for (final name in names) {
        await messaging.subscribeToTopic('school_$name');
      }
      await prefs.setStringList(_key, names);
    } catch (_) {
      // Push is extra; the notice list still works.
    }
  }
}

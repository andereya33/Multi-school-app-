// Firebase options for mult-school-app-1 (Android, Windows); regenerate with FlutterFire
// CLI.
// ignore_for_file: type=lint
import 'package:firebase_core/firebase_core.dart' show FirebaseOptions;
import 'package:flutter/foundation.dart'
    show defaultTargetPlatform, kIsWeb, TargetPlatform;

class DefaultFirebaseOptions {
  static FirebaseOptions get currentPlatform {
    if (kIsWeb) {
      throw UnsupportedError(
        'DefaultFirebaseOptions have not been configured for web.',
      );
    }
    switch (defaultTargetPlatform) {
      case TargetPlatform.android:
        return android;
      case TargetPlatform.windows:
        if (windows.appId.startsWith('REPLACE_')) {
          throw UnsupportedError(
            'The Windows Firebase app is not registered yet. Replace the '
            'REPLACE_ placeholders in firebase_options.dart.',
          );
        }
        return windows;
      default:
        throw UnsupportedError(
          'DefaultFirebaseOptions are not configured for this platform.',
        );
    }
  }

  static const FirebaseOptions android = FirebaseOptions(
    apiKey: 'AIzaSyAkGOT6v2gDGQYiQWu7Z12zV-BmSSHGYME',
    appId: '1:24728410972:android:4458c90db423d9cd9bbf99',
    messagingSenderId: '24728410972',
    projectId: 'mult-school-app-1',
    storageBucket: 'mult-school-app-1.firebasestorage.app',
  );
  // Windows apps register as web apps, hence `web` in the id.
  static const FirebaseOptions windows = FirebaseOptions(
    apiKey: 'REPLACE_API_KEY',
    appId: 'REPLACE_APP_ID',
    messagingSenderId: '24728410972',
    projectId: 'mult-school-app-1',
    authDomain: 'mult-school-app-1.firebaseapp.com',
    storageBucket: 'mult-school-app-1.firebasestorage.app',
  );
}

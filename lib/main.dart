import 'package:material_ui/material_ui.dart';
import 'package:cloud_firestore/cloud_firestore.dart';
import 'package:firebase_core/firebase_core.dart';

import 'app.dart';
import 'data/services/local_data_cleaner.dart';
import 'firebase_options.dart';

/// Entry point; Firebase init failure is non-fatal so the app still opens.
Future<void> main() async {
  WidgetsFlutterBinding.ensureInitialized();

  try {
    await Firebase.initializeApp(
      options: DefaultFirebaseOptions.currentPlatform,
    );
    // Keep data on the device for offline use (1 GB cache).
    FirebaseFirestore.instance.settings = const Settings(
      persistenceEnabled: true,
      cacheSizeBytes: 1024 * 1024 * 1024,
    );
    // A person who signed out last time leaves nothing saved behind.
    await LocalDataCleaner.clearSavedRecordsIfPending();
  } catch (e) {
    debugPrint('Firebase.initializeApp() failed — app will run without '
        'Firebase services: $e');
  }

  runApp(const SchoolApp());
}

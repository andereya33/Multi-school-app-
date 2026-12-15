import 'package:material_ui/material_ui.dart';
import 'package:cloud_firestore/cloud_firestore.dart';
import 'package:firebase_core/firebase_core.dart';

import 'app.dart';
import 'core/errors/app_failure.dart';
import 'core/school/school_db.dart';
import 'data/services/school_directory.dart';
import 'data/services/local_data_cleaner.dart';
import 'firebase_options.dart';

/// Entry point; Firebase init failure is non-fatal so the app still opens.
Future<void> main() async {
  WidgetsFlutterBinding.ensureInitialized();

  try {
    await Firebase.initializeApp(
      options: DefaultFirebaseOptions.currentPlatform,
    );
  } catch (e) {
    debugPrint('Firebase.initializeApp() failed — app will run without '
        'Firebase services: $e');
    runApp(const SchoolApp());
    return;
  }

  try {
    // The school this build is for; its own database is used from here on.
    await SchoolDirectory().useBuildSchool();
  } on AppFailure catch (e) {
    // Never fall back to another school's data.
    runApp(SchoolUnavailableApp(message: e.message));
    return;
  }

  try {
    // Keep data on the device for offline use (1 GB cache).
    SchoolDb.firestore.settings = const Settings(
      persistenceEnabled: true,
      cacheSizeBytes: 1024 * 1024 * 1024,
    );
    // A person who signed out last time leaves nothing saved behind.
    await LocalDataCleaner.clearSavedRecordsIfPending();
  } catch (e) {
    debugPrint('Firestore setup failed — app will run without it: $e');
  }

  runApp(const SchoolApp());
}

/// Shown instead of the app when the school this build is for cannot be used.
class SchoolUnavailableApp extends StatelessWidget {
  const SchoolUnavailableApp({super.key, required this.message});

  final String message;

  @override
  Widget build(BuildContext context) {
    return MaterialApp(
      home: Scaffold(
        body: Center(
          child: Padding(
            padding: const EdgeInsets.all(32),
            child: Text(message, textAlign: TextAlign.center),
          ),
        ),
      ),
    );
  }
}

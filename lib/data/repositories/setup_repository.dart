import 'package:cloud_firestore/cloud_firestore.dart';
import 'package:firebase_auth/firebase_auth.dart';
import 'package:firebase_core/firebase_core.dart';

import '../../core/errors/app_failure.dart';
import '../services/connectivity_guard.dart';
import '../../core/school/school_db.dart';

/// First-run setup. `system/setup` is created once, in the same batch as the
/// Leading Director's record.
class SetupRepository {
  static const _secondaryAppName = 'director-setup';

  final FirebaseFirestore _firestore;

  SetupRepository({FirebaseFirestore? firestore})
      : _firestore = firestore ?? SchoolDb.firestore;

  /// True once set up. A throw means unknown, never "not set up".
  Future<bool> isSetupComplete() async {
    final doc = await _firestore.collection('system').doc('setup').get();
    return doc.exists;
  }

  /// Creates the Leading Director from a Google account. Uses a secondary
  /// Firebase app so the app's own auth state isn't touched until the record
  /// exists; the caller signs in after.
  Future<void> registerDirector(AuthCredential google) async {
    await ConnectivityGuard.requireOnline();
    final app = await _secondaryApp();
    final auth = FirebaseAuth.instanceFor(app: app);
    final firestore = SchoolDb.firestoreFor(app);

    final User user;
    try {
      user = (await auth.signInWithCredential(google)).user!;
    } on FirebaseAuthException catch (e) {
      throw StaffManagementFailure(
        e.message ?? 'Google sign-in failed. Please try again.',
      );
    }

    final email = (user.email ?? '').trim().toLowerCase();
    try {
      final batch = firestore.batch();
      batch.set(firestore.collection('system').doc('setup'), {
        'directorUid': user.uid,
        'createdAt': FieldValue.serverTimestamp(),
      });
      batch.set(firestore.collection('staff').doc(user.uid), {
        'name': directorName(user.displayName, email),
        'email': email,
        'role': 'director',
        'leading': true,
        'status': 'active',
        'createdAt': FieldValue.serverTimestamp(),
        'createdBy': user.uid,
      });
      await batch.commit();
    } catch (e) {
      throw _mapWriteError(e);
    } finally {
      // The Google account is the person's own: sign out, never delete.
      await auth.signOut();
    }
  }

  /// A name the rules accept (2 to 100 characters); editable afterwards.
  static String directorName(String? displayName, String email) {
    var name = (displayName ?? '').trim();
    if (name.length < 2) name = email.split('@').first;
    if (name.length < 2) name = 'Director';
    return name.length > 100 ? name.substring(0, 100) : name;
  }

  AppFailure _mapWriteError(Object e) {
    if (e is FirebaseException && e.code == 'permission-denied') {
      return const StaffManagementFailure(
        'This school has already been set up. Ask the Leading Director for '
        'an invite.',
      );
    }
    if (e is FirebaseException && e.code == 'unavailable') {
      return const StaffManagementFailure(
        'No internet connection. Check your connection and try again.',
      );
    }
    return StaffManagementFailure('Setup failed: $e');
  }

  Future<FirebaseApp> _secondaryApp() async {
    for (final app in Firebase.apps) {
      if (app.name == _secondaryAppName) return app;
    }
    return Firebase.initializeApp(
      name: _secondaryAppName,
      options: Firebase.app().options,
    );
  }
}

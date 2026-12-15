import 'package:cloud_firestore/cloud_firestore.dart';
import 'package:firebase_core/firebase_core.dart';

import 'school_context.dart';

/// Firestore for the chosen school: its own database, never shared with
/// another school. Use this instead of `FirebaseFirestore.instance`.
class SchoolDb {
  SchoolDb._();

  static FirebaseFirestore get firestore => firestoreFor(Firebase.app());

  /// The same school's database on another Firebase app (the secondary app
  /// used to create accounts without signing the user out).
  static FirebaseFirestore firestoreFor(FirebaseApp app) {
    final database = SchoolContext.database;
    return database == null
        ? FirebaseFirestore.instanceFor(app: app)
        : FirebaseFirestore.instanceFor(app: app, databaseId: database);
  }

  /// The platform database that lists the schools (public: school names only).
  static FirebaseFirestore get platform => FirebaseFirestore.instanceFor(
        app: Firebase.app(),
        databaseId: SchoolContext.platformDatabase,
      );
}

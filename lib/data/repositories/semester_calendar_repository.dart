import '../models/pending_action.dart';
import '../services/verification_gate.dart';
import 'package:cloud_firestore/cloud_firestore.dart';
import 'package:firebase_auth/firebase_auth.dart';

import '../../core/errors/app_failure.dart';
import '../models/semester_calendar.dart';
import '../models/semester_end.dart';
import '../services/connectivity_guard.dart';
import '../../core/school/school_db.dart';

/// `settings/semester`: the semester calendar. The Registrar and his assistants (rules). The
/// Worker's own markers on the document are never touched from here.
class SemesterCalendarRepository {
  final FirebaseFirestore _firestore;
  final FirebaseAuth _auth;

  SemesterCalendarRepository({FirebaseFirestore? firestore, FirebaseAuth? auth})
      : _firestore = firestore ?? SchoolDb.firestore,
        _auth = auth ?? FirebaseAuth.instance;

  DocumentReference<Map<String, dynamic>> get _doc =>
      _firestore.collection('settings').doc('semester');

  /// The calendar, live; every date reads as unset while there is none.
  Stream<SemesterCalendar> watch() =>
      _doc.snapshots().map((snap) => SemesterCalendar.fromMap(snap.data()));

  /// Sets one date.
  Future<void> setDate(CalendarDate field, DateTime date) async {
    await ConnectivityGuard.requireOnline();
    final uid = _auth.currentUser?.uid;
    if (uid == null) {
      throw const UnauthorizedActionFailure('Please sign in again.');
    }
    await const VerificationGate().hold(
      PendingType.semesterDate,
      target: field.name,
      summary: 'Set ${field.name} to ${SemesterEnd.format(date)}',
      payload: () => {'field': field.name, 'date': SemesterEnd.format(date)},
    );
    try {
      await _doc.set({
        field.name: SemesterEnd.format(date),
        'updatedBy': uid,
        'updatedAt': FieldValue.serverTimestamp(),
      }, SetOptions(merge: true));
    } on FirebaseException {
      throw const UnknownFailure(
        'Could not save the date. Check your connection and permissions.',
      );
    }
  }
}

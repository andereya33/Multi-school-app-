import 'package:cloud_firestore/cloud_firestore.dart';
import 'package:firebase_auth/firebase_auth.dart';

import '../../core/errors/app_failure.dart';
import '../../core/utils/student_number.dart';
import '../models/discipline_report.dart';
import '../models/notice.dart';
import '../models/pending_action.dart';
import '../models/trash_item.dart';
import 'notice_repository.dart';
import 'trash_repository.dart';
import '../services/connectivity_guard.dart';
import '../services/verification_gate.dart';
import '../../core/school/school_db.dart';

/// `discipline_reports`: logging by staff and tutors, and the Registrar's
/// decision. The rules decide who may do what.
class DisciplineReportRepository {
  static const _gate = VerificationGate();

  FirebaseFirestore get _firestore => SchoolDb.firestore;

  CollectionReference<Map<String, dynamic>> get _reports =>
      _firestore.collection('discipline_reports');

  String get _uid {
    final uid = FirebaseAuth.instance.currentUser?.uid;
    if (uid == null) {
      throw const UnauthorizedActionFailure('Please sign in again.');
    }
    return uid;
  }

  Stream<List<DisciplineReport>> _watch(Query<Map<String, dynamic>> query) =>
      query.snapshots().map((found) => DisciplineReport.sorted([
            for (final d in found.docs)
              DisciplineReport.fromMap(d.id, d.data()),
          ]));

  /// The signed-in person's own reports.
  Stream<List<DisciplineReport>> watchMine() =>
      _watch(_reports.where('reportedBy', isEqualTo: _uid));

  /// The Registrar's inbox.
  Stream<List<DisciplineReport>> watchPending() =>
      _watch(_reports.where('state', isEqualTo: ReportState.pending.name));

  /// [role] is the stored staff role, or 'tutor'.
  Future<void> submit({
    required String studentNumber,
    required String studentName,
    required String date,
    required String offence,
    required String action,
    required String name,
    required String role,
  }) =>
      _commit(() => _reports.add({
            'studentNumber': studentNumber,
            'studentName': studentName,
            'date': date,
            'offence': offence,
            'action': action,
            'reportedBy': _uid,
            'reportedByName': name,
            'reportedByRole': role,
            'createdAt': FieldValue.serverTimestamp(),
            'state': ReportState.pending.name,
            'outcome': '',
            'decidedBy': null,
            'decidedAt': null,
          }));

  /// Verifies or ignores [report] and tells the reporter, in one batch.
  /// Verifying also creates the case and shows it to the student. Ignoring
  /// moves the report to Trash (the Registrar can restore it).
  Future<void> decide(
    DisciplineReport report, {
    required bool verify,
    required String outcome,
    required String registrarName,
  }) async {
    await ConnectivityGuard.requireOnline();
    final uid = _uid;
    // An assistant's decision waits for approval while the Registrar's
    // Auto-verify is off.
    await _gate.hold(
      verify ? PendingType.disciplineVerify : PendingType.disciplineIgnore,
      target: 'discipline_reports/${report.id}',
      summary: '${verify ? 'Verify' : 'Ignore'} report on '
          '${report.studentName} (${report.studentNumber})',
      payload: () => {'reportId': report.id, 'outcome': outcome},
    );
    final batch = _firestore.batch();
    if (verify) {
      _stageVerify(batch, report, uid, outcome);
    } else {
      await _stageIgnore(batch, report, uid, outcome);
    }
    batch.set(
      _firestore.collection('notices').doc(),
      NoticeRepository.build(
        toUid: report.reportedBy,
        kind: NoticeKind.disciplineOutcome,
        title: verify ? 'Your report was verified' : 'Your report was reviewed',
        body: outcome,
        fromUid: uid,
        fromName: registrarName,
        ref: (type: 'discipline_report', id: report.id),
      ),
    );
    await _commit(batch.commit);
  }

  /// Verifies a report that is still waiting, as it is now: used when the
  /// Registrar approves an assistant's request.
  Future<void> verifyById(
    String reportId, {
    required String outcome,
    required String registrarName,
  }) =>
      _decideById(
        reportId,
        verify: true,
        outcome: outcome,
        registrarName: registrarName,
      );

  /// Ignores a report that is still waiting, as it is now: used when the
  /// Registrar approves an assistant's request.
  Future<void> ignoreById(
    String reportId, {
    required String outcome,
    required String registrarName,
  }) =>
      _decideById(
        reportId,
        verify: false,
        outcome: outcome,
        registrarName: registrarName,
      );

  Future<void> _decideById(
    String reportId, {
    required bool verify,
    required String outcome,
    required String registrarName,
  }) async {
    final Map<String, dynamic>? data;
    try {
      data = (await _reports.doc(reportId).get()).data();
    } on FirebaseException {
      throw const UnknownFailure('Could not load the report. Try again.');
    }
    if (data == null || data['state'] != ReportState.pending.name) {
      throw const UnknownFailure('This report is no longer waiting.');
    }
    await decide(
      DisciplineReport.fromMap(reportId, data),
      verify: verify,
      outcome: outcome,
      registrarName: registrarName,
    );
  }

  void _stageVerify(
    WriteBatch batch,
    DisciplineReport report,
    String uid,
    String outcome,
  ) {
    final stamp = {
      'updatedBy': uid,
      'updatedAt': FieldValue.serverTimestamp(),
    };
    final item = report.toCase();
    batch
      ..update(_reports.doc(report.id), {
        'state': ReportState.verified.name,
        'outcome': outcome,
        'decidedBy': uid,
        'decidedAt': FieldValue.serverTimestamp(),
      })
      ..set(_firestore.collection('discipline_cases').doc(item.id), {
        'studentNumber': item.studentNumber,
        ...item.toStudentMap(),
        'visible': item.visible,
        ...stamp,
      })
      ..set(
        _firestore
            .collection('student_discipline')
            .doc(StudentNumber.bioKey(item.studentNumber)),
        {
          'studentNumber': item.studentNumber,
          'cases': {item.id: item.toStudentMap()},
          ...stamp,
        },
        SetOptions(
          mergeFields: [
            'studentNumber',
            FieldPath(['cases', item.id]),
            'updatedBy',
            'updatedAt',
          ],
        ),
      );
  }

  /// The report leaves the inbox for Trash, keeping its whole record with the
  /// decision on it.
  Future<void> _stageIgnore(
    WriteBatch batch,
    DisciplineReport report,
    String uid,
    String outcome,
  ) async {
    final original = _reports.doc(report.id);
    final Map<String, dynamic>? data;
    try {
      data = (await original.get()).data();
    } on FirebaseException {
      throw const UnknownFailure('Could not load the report. Try again.');
    }
    if (data == null) {
      throw const UnknownFailure('This report is no longer in the inbox.');
    }
    final label = '${report.studentName} (${report.studentNumber}): ${report.offence}';
    TrashRepository().stage(
      batch,
      kind: TrashKind.disciplineReport,
      original: original,
      data: {
        ...data,
        'state': ReportState.ignored.name,
        'outcome': outcome,
        'decidedBy': uid,
        'decidedAt': FieldValue.serverTimestamp(),
      },
      label: label.length > 200 ? label.substring(0, 200) : label,
    );
  }

  Future<void> _commit(Future<Object?> Function() write) async {
    try {
      await write();
    } on FirebaseException {
      throw const UnknownFailure(
        'Could not save. Check your connection and permissions.',
      );
    }
  }
}

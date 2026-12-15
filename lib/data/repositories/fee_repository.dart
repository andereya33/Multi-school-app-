import 'package:cloud_firestore/cloud_firestore.dart';
import 'package:firebase_auth/firebase_auth.dart';
import '../models/student_fee.dart';
import '../../core/constants/academic_structure.dart';
import '../../core/errors/app_failure.dart';
import '../models/pending_action.dart';
import '../services/verification_gate.dart';
import '../../core/utils/student_number.dart';
import '../services/connectivity_guard.dart';
import '../../core/school/school_db.dart';

part 'fee_numbers_guardians.dart';
part 'fee_class_tuition.dart';
part 'fee_records_write.dart';

/// Tuition records. Rules require `paid` to change with a payment.
class FeeRepository {
  final FirebaseFirestore _firestore;
  final FirebaseAuth _auth;
  static const _gate = VerificationGate();

  FeeRepository({FirebaseFirestore? firestore, FirebaseAuth? auth})
      : _firestore = firestore ?? SchoolDb.firestore,
        _auth = auth ?? FirebaseAuth.instance;

  CollectionReference<Map<String, dynamic>> get _fees =>
      _firestore.collection('student_fees');

  Stream<List<StudentFee>> watchAll() => _fees.snapshots().map(
        (snap) => snap.docs.map(StudentFee.fromFirestore).toList()
          ..sort((a, b) {
            final byName =
                a.name.toLowerCase().compareTo(b.name.toLowerCase());
            return byName != 0 ? byName : b.id.compareTo(a.id);
          }),
      );

  /// Null if the record does not exist.
  Stream<StudentFee?> watch(String feeId) => _fees.doc(feeId).snapshots().map(
        (doc) => doc.exists ? StudentFee.fromFirestore(doc) : null,
      );

  Stream<List<FeePayment>> watchPayments(String feeId) => _fees
      .doc(feeId)
      .collection('payments')
      .orderBy('createdAt', descending: true)
      .snapshots()
      .map((snap) => snap.docs.map(FeePayment.fromFirestore).toList());

  CollectionReference<Map<String, dynamic>> get _numbers =>
      _firestore.collection('fee_numbers');

  /// The latest records, straight from the server.
  Future<List<StudentFee>> recordsFor(String paymentNumber) => _fetch(
        _fees.where('paymentNumber', isEqualTo: paymentNumber),
      );

  /// Newest first. Bursar and Principal level.
  Future<List<StudentFee>> recordsForStudent(String studentNumber) async => (await _fetch(
        _fees.where('studentNumber', isEqualTo: StudentNumber.normalize(studentNumber)),
      ))
        ..sort((a, b) => b.id.compareTo(a.id));

  /// Every record of one class: a programme, year and semester.
  Future<List<StudentFee>> classRecords(
    ProgramType programType,
    int year,
    int semester,
  ) =>
      _fetch(
        _fees
            .where('programType', isEqualTo: programType.name)
            .where('year', isEqualTo: year)
            .where('semester', isEqualTo: semester),
      );

  Future<List<StudentFee>> _fetch(Query<Map<String, dynamic>> query) async {
    try {
      // Live when online; the saved copy when offline.
      final found = await query.get();
      return found.docs.map(StudentFee.fromFirestore).toList();
    } on FirebaseException {
      throw const FeeFailure(
        'Could not load the records. Connect to the internet once and '
        'try again.',
      );
    }
  }

  String get _uid {
    final uid = _auth.currentUser?.uid;
    if (uid == null) {
      throw const UnauthorizedActionFailure('Please sign in again.');
    }
    return uid;
  }

  Map<String, dynamic> _stamp() => {
        'updatedBy': _uid,
        'updatedAt': FieldValue.serverTimestamp(),
      };

  Future<void> _run(Future<void> Function() action) async {
    await ConnectivityGuard.requireOnline();
    try {
      await action();
    } on AppFailure {
      rethrow;
    } on FirebaseException catch (e) {
      throw FeeFailure(
        e.code == 'permission-denied'
            ? 'You do not have permission to change fee records.'
            : 'Could not save. Check your connection and try again.',
      );
    }
  }
}

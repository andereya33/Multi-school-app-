import 'package:cloud_firestore/cloud_firestore.dart';
import '../../core/school/school_db.dart';

/// The student a sign-in account is tied to (`student_links/{uid}`). Only the
/// Worker writes it; the account's owner can read their own.
class StudentLink {
  final String studentId;
  final String studentNumber;
  final String studentKey;
  const StudentLink({
    required this.studentId,
    required this.studentNumber,
    required this.studentKey,
  });
}

class StudentLinkRepository {
  final FirebaseFirestore? _firestoreOverride;

  StudentLinkRepository({FirebaseFirestore? firestore})
    : _firestoreOverride = firestore;

  FirebaseFirestore get _firestore =>
      _firestoreOverride ?? SchoolDb.firestore;

  /// Null when this account has no link. With [cacheFirst] a link saved on the
  /// phone is used when the server cannot be reached.
  Future<StudentLink?> getOwn(String uid, {bool cacheFirst = false}) async {
    final ref = _firestore.collection('student_links').doc(uid);
    DocumentSnapshot<Map<String, dynamic>> snap;
    try {
      snap = await ref.get();
    } on FirebaseException {
      if (!cacheFirst) rethrow;
      snap = await ref.get(const GetOptions(source: Source.cache));
    }
    final data = snap.data();
    if (data == null) return null;
    final number = data['studentNumber'];
    final id = data['studentId'];
    final key = data['studentKey'];
    if (number is! String || id is! String || key is! String) return null;
    return StudentLink(studentId: id, studentNumber: number, studentKey: key);
  }

  Future<bool> hasLink(String uid) async => await getOwn(uid) != null;
}

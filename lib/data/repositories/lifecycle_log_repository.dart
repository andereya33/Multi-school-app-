import 'package:cloud_firestore/cloud_firestore.dart';

import '../models/lifecycle_log.dart';
import '../../core/school/school_db.dart';

/// Reads the log of automatic changes made when results were published.
class LifecycleLogRepository {
  final FirebaseFirestore _firestore;

  LifecycleLogRepository({FirebaseFirestore? firestore})
      : _firestore = firestore ?? SchoolDb.firestore;

  /// Every entry, with when it was written.
  Future<List<LoggedChange>> all() async {
    final snap = await _firestore.collection('lifecycle_log').get();
    return [
      for (final d in snap.docs)
        if ((LogKind.parse(d.data()['kind']), d.data()['createdAt'])
            case (final LogKind kind, final Timestamp at))
          (
            kind: kind,
            personId: d.data()['personId'] as String? ?? '',
            at: at.toDate(),
          ),
    ];
  }
}

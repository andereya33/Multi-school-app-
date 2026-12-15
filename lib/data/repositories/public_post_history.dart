import '../models/pending_action.dart';
import '../services/verification_gate.dart';
import 'package:cloud_firestore/cloud_firestore.dart';
import 'package:firebase_auth/firebase_auth.dart';
import '../../core/errors/app_failure.dart';
import '../models/notice.dart';
import '../models/post_version.dart';
import '../models/public_post.dart';
import 'notice_repository.dart';
import '../services/connectivity_guard.dart';
import '../../core/school/school_db.dart';

/// Edit, hide, remove and log posts. Nothing is erased; rules decide who.
class PublicPostHistoryRepository {
  final FirebaseFirestore _firestore;
  final FirebaseAuth _auth;

  PublicPostHistoryRepository({FirebaseFirestore? firestore, FirebaseAuth? auth})
      : _firestore = firestore ?? SchoolDb.firestore,
        _auth = auth ?? FirebaseAuth.instance;

  CollectionReference<Map<String, dynamic>> get _posts =>
      _firestore.collection('public_posts');

  String _uid() {
    final uid = _auth.currentUser?.uid;
    if (uid == null) {
      throw const UnauthorizedActionFailure('Please sign in again.');
    }
    return uid;
  }

  /// Edit own text, saving the old version in the same batch.
  Future<void> edit(
    PublicPost post, {
    required String title,
    required String body,
    required PublicCategory category,
    DateTime? eventDate,
    String? mediaUrl,
  }) async {
    await ConnectivityGuard.requireOnline();
    final uid = _uid();
    final ref = _posts.doc(post.id);
    final hasMedia = mediaUrl != null && mediaUrl.isNotEmpty;
    try {
      final batch = _firestore.batch();
      batch.set(ref.collection('versions').doc('${post.version}'), {
        'title': post.title,
        'body': post.body,
        'category': post.category.name,
        if (post.eventDate != null)
          'eventDate': Timestamp.fromDate(post.eventDate!),
        if (post.mediaUrl != null && post.mediaUrl!.isNotEmpty)
          'mediaUrl': post.mediaUrl,
        'version': post.version,
        'savedAt': FieldValue.serverTimestamp(),
        'savedBy': uid,
      });
      batch.update(ref, {
        'title': title,
        'body': body,
        'category': category.name,
        'eventDate': eventDate == null
            ? FieldValue.delete()
            : Timestamp.fromDate(eventDate),
        'mediaUrl': hasMedia ? mediaUrl : FieldValue.delete(),
        'version': post.version + 1,
        'editedAt': FieldValue.serverTimestamp(),
      });
      await batch.commit();
    } catch (e) {
      throw _mapError(e);
    }
  }

  /// Owner delete: hidden, kept in the log.
  Future<void> hide(String postId) async {
    await ConnectivityGuard.requireOnline();
    try {
      await _posts.doc(postId).update({
        'status': PostStatus.deleted.name,
        'deletedAt': FieldValue.serverTimestamp(),
      });
    } catch (e) {
      throw _mapError(e);
    }
  }

  /// Principal level removal, with a notice to the owner.
  Future<void> remove(
    PublicPost post, {
    required String adminName,
    String reason = '',
  }) =>
      removeById(
        postId: post.id,
        authorId: post.authorId,
        postTitle: post.title,
        adminName: adminName,
        reason: reason,
      );

  Future<void> removeById({
    required String postId,
    required String authorId,
    required String postTitle,
    required String adminName,
    String reason = '',
  }) async {
    await ConnectivityGuard.requireOnline();
    await const VerificationGate().holdLazy(
      PendingType.postRemove,
      target: postId,
      summary: () async => 'Remove the post "$postTitle"',
      payload: () => {
      'postId': postId,
      'authorId': authorId,
      'title': postTitle,
      'reason': reason.trim(),
    },
    );
    final uid = _uid();
    final why = reason.trim();
    try {
      final batch = _firestore.batch();
      batch.update(_posts.doc(postId), {
        'status': PostStatus.removed.name,
        'removedBy': uid,
        'removedByName': adminName,
        'removedAt': FieldValue.serverTimestamp(),
        if (why.isNotEmpty) 'removedReason': why,
      });
      // A notice to yourself is not allowed, and not needed.
      if (authorId != uid) {
        batch.set(
          _firestore.collection('notices').doc(),
          NoticeRepository.build(
            toUid: authorId,
            kind: NoticeKind.postRemoved,
            title: 'Your post was removed',
            body: 'An administrator removed your post "$postTitle".'
                '${why.isEmpty ? '' : ' Reason: $why'}',
            fromUid: uid,
            fromName: adminName,
            ref: (type: 'public_post', id: postId),
          ),
        );
      }
      await batch.commit();
    } catch (e) {
      throw _mapError(e);
    }
  }

  /// All posts, newest first. Registrar and Principal level.
  Future<List<PublicPost>> fetchLog({int limit = 50}) async {
    try {
      final snap =
          await _posts.orderBy('createdAt', descending: true).limit(limit).get();
      return snap.docs.map(PublicPost.fromFirestore).toList();
    } catch (e) {
      throw _mapError(e);
    }
  }

  /// Earlier versions, oldest first. Owner and log readers.
  Future<List<PostVersion>> fetchVersions(String postId) async {
    try {
      final snap =
          await _posts.doc(postId).collection('versions').orderBy('version').get();
      return [for (final d in snap.docs) PostVersion.fromMap(d.data())];
    } catch (e) {
      throw _mapError(e);
    }
  }

  AppFailure _mapError(Object e) {
    if (e is FirebaseException && e.code == 'permission-denied') {
      return const UnauthorizedActionFailure(
        'You do not have permission to do that.',
      );
    }
    if (e is AppFailure) return e;
    return const UnknownFailure('Something went wrong. Please try again.');
  }
}

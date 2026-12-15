import 'package:cloud_firestore/cloud_firestore.dart';
import 'package:firebase_auth/firebase_auth.dart';
import '../../core/errors/app_failure.dart';
import '../models/signed_document.dart';
import '../services/connectivity_guard.dart';
import '../../core/school/school_db.dart';

/// Stored result documents (`signed_documents`). The rules decide who may do
/// what; the messages here say what went wrong in plain words.
class SignedDocumentRepository {
  CollectionReference<Map<String, dynamic>> get _col =>
      SchoolDb.firestore.collection('signed_documents');

  String get _uid {
    final uid = FirebaseAuth.instance.currentUser?.uid;
    if (uid == null) {
      throw const UnauthorizedActionFailure('Please sign in again.');
    }
    return uid;
  }

  List<SignedDocument> _docs(QuerySnapshot<Map<String, dynamic>> snap) => [
        for (final d in snap.docs) SignedDocument.fromMap(d.id, d.data()),
      ]..sort((a, b) => (b.updatedAt ?? DateTime(0))
          .compareTo(a.updatedAt ?? DateTime(0)));

  /// Everything the Registrar side may see.
  Stream<List<SignedDocument>> watchAll() => _col.snapshots().map(_docs);

  /// Documents waiting for this signer.
  Stream<List<SignedDocument>> watchForSigner() => _col
      .where('signerUid', isEqualTo: _uid)
      .snapshots()
      .map(_docs);

  /// Documents the Registrar has released.
  Stream<List<SignedDocument>> watchReleased() => _col
      .where('status', isEqualTo: SignedDocumentStatus.released.wire)
      .snapshots()
      .map(_docs);

  Stream<SignedDocument?> watch(String id) => _col.doc(id).snapshots().map(
        (s) => s.exists ? SignedDocument.fromMap(s.id, s.data()!) : null,
      );

  Future<T> _run<T>(String failure, Future<T> Function() action) async {
    await ConnectivityGuard.requireOnline();
    try {
      return await action();
    } on FirebaseException {
      throw CourseworkFailure(failure);
    }
  }

  DocumentStamp _preparedStamp(String name, String position) =>
      DocumentStamp.mine(uid: _uid, name: name, position: position);

  /// Saves a new draft; returns its id. The preparer's typed name, position
  /// and initials are stamped on it.
  Future<String> create({
    required String kind,
    required String studentNumber,
    required String studentName,
    required String title,
    required String content,
    required String createdByName,
    required String createdByPosition,
  }) =>
      _run('Could not save the document. Try again.', () async {
        final ref = await _col.add({
          'kind': kind,
          'studentNumber': studentNumber,
          'studentName': studentName,
          'title': title,
          'content': content,
          'status': SignedDocumentStatus.draft.wire,
          'createdBy': _uid,
          'createdByName': createdByName,
          'signerUid': null,
          'signerName': null,
          'signatures': <Object>[],
          'preparedBy': _preparedStamp(createdByName, createdByPosition)
              .toWrite({'type': SignatureType.typed.wire}),
          'returnReason': null,
          'releasedAt': null,
          'createdAt': FieldValue.serverTimestamp(),
          'updatedAt': FieldValue.serverTimestamp(),
        });
        return ref.id;
      });

  /// New wording. Every signature and the boss's mark are cleared, the editor
  /// is stamped as the preparer, and a document that has a signer goes back
  /// to them.
  Future<void> edit(
    SignedDocument document, {
    required String title,
    required String content,
    required String editorName,
    required String editorPosition,
  }) =>
      _run('Could not save the changes. The document may be released.', () {
        return _col.doc(document.id).update({
          'title': title,
          'content': content,
          'signatures': <Object>[],
          'preparedBy': _preparedStamp(editorName, editorPosition)
              .toWrite({'type': SignatureType.typed.wire}),
          'verifiedBy': null,
          'returnReason': null,
          'status': (document.signerUid == null
                  ? SignedDocumentStatus.draft
                  : SignedDocumentStatus.awaitingSignature)
              .wire,
          'updatedAt': FieldValue.serverTimestamp(),
        });
      });

  /// Adds the caller's own typed signature (Registrar or chosen signer). The
  /// Registrar's signature on a document someone else prepared also stamps
  /// the Registrar's verification mark ([verify]); nobody can sign or verify
  /// in the Registrar's place, and Auto-verify has no part in it.
  Future<void> sign(
    SignedDocument document, {
    required String name,
    required String position,
    bool verify = false,
  }) =>
      _run('Could not sign. Check that the document is waiting for you.', () {
        return _col.doc(document.id).update({
          'signatures': [
            for (final s in document.signatures) s.toKeep(),
            DocumentSignature(uid: _uid, name: name, position: position)
                .toWrite(),
          ],
          if (verify &&
              document.preparedBy != null &&
              document.preparedBy!.uid != _uid)
            'verifiedBy': DocumentStamp.mine(
              uid: _uid,
              name: name,
              position: position,
            ).toWrite({'mark': 'verified'}),
          'updatedAt': FieldValue.serverTimestamp(),
        });
      });

  /// Picks or changes the second signer, who is told by the screen.
  Future<void> setSigner(
    SignedDocument document, {
    required String signerUid,
    required String signerName,
  }) =>
      _run('Could not add the signer. They may have signed already.', () {
        return _col.doc(document.id).update({
          'signerUid': signerUid,
          'signerName': signerName,
          'status': SignedDocumentStatus.awaitingSignature.wire,
          'returnReason': null,
          'updatedAt': FieldValue.serverTimestamp(),
        });
      });

  Future<void> removeSigner(SignedDocument document) =>
      _run('Could not remove the signer. They may have signed already.', () {
        return _col.doc(document.id).update({
          'signerUid': null,
          'signerName': null,
          'status': SignedDocumentStatus.draft.wire,
          'returnReason': null,
          'updatedAt': FieldValue.serverTimestamp(),
        });
      });

  /// The signer sends it back with a reason.
  Future<void> returnIt(SignedDocument document, String reason) =>
      _run('Could not return the document. Give a short reason.', () {
        return _col.doc(document.id).update({
          'status': SignedDocumentStatus.returned.wire,
          'returnReason': reason.trim(),
          'updatedAt': FieldValue.serverTimestamp(),
        });
      });

  /// Only when everyone chosen has signed; the rules check it too.
  Future<void> release(SignedDocument document) =>
      _run('Could not release. Every chosen signer must sign first.', () {
        return _col.doc(document.id).update({
          'status': SignedDocumentStatus.released.wire,
          'releasedAt': FieldValue.serverTimestamp(),
          'updatedAt': FieldValue.serverTimestamp(),
        });
      });

  Future<void> delete(SignedDocument document) =>
      _run('Could not delete. A released document stays.', () {
        return _col.doc(document.id).delete();
      });
}

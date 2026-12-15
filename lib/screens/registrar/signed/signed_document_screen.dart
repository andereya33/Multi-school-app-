import 'package:firebase_auth/firebase_auth.dart' show FirebaseAuth;
import 'package:intl/intl.dart';
import 'package:material_ui/material_ui.dart';
import 'package:provider/provider.dart';
import '../../../core/errors/app_failure.dart';
import '../../../core/utils/result_pdf.dart';
import '../../../core/utils/save_file.dart';
import '../../../core/utils/staff_access.dart';
import '../../../core/utils/student_number.dart';
import '../../../data/models/notice.dart';
import '../../../data/models/result_document.dart';
import '../../../data/models/result_document_json.dart';
import '../../../data/models/signed_document.dart';
import '../../../data/models/staff_account.dart';
import '../../../data/repositories/notice_repository.dart';
import '../../../data/repositories/school_repository.dart';
import '../../../data/repositories/signed_document_repository.dart';
import '../../../data/repositories/student_bio_repository.dart';
import '../../../data/repositories/staff_repository.dart';
import '../../../providers/auth_provider.dart';
import '../../../widgets/common/app_loading_indicator.dart';
import '../documents/result_document_screen.dart';

part 'signed_document_actions.dart';
part 'signed_document_body.dart';

/// One kept document: its signatures, and what the person may do with it.
/// The Registrar signs, picks the second signer and releases; the chosen
/// signer signs or returns it. The rules enforce the same.
class SignedDocumentScreen extends StatefulWidget {
  final String id;
  const SignedDocumentScreen({super.key, required this.id});

  @override
  State<SignedDocumentScreen> createState() => _SignedDocumentScreenState();
}

class _SignedDocumentScreenState extends State<SignedDocumentScreen> {
  final _repository = SignedDocumentRepository();
  late final _stream = _repository.watch(widget.id);
  bool _busy = false;

  String? get _me => FirebaseAuth.instance.currentUser?.uid;

  @override
  Widget build(BuildContext context) {
    return StreamBuilder<SignedDocument?>(
      stream: _stream,
      builder: (context, snapshot) {
        final document = snapshot.data;
        return Scaffold(
          appBar: AppBar(title: Text(document?.title ?? 'Document')),
          body: snapshot.connectionState == ConnectionState.waiting &&
                  document == null
              ? const AppLoadingIndicator()
              : document == null
                  ? const Center(child: Text('This document was removed.'))
                  : _buildBody(document),
        );
      },
    );
  }
}

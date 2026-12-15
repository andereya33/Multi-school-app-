import 'package:material_ui/material_ui.dart';
import 'package:provider/provider.dart';
import 'package:intl/intl.dart';
import '../../../core/errors/app_failure.dart';
import '../../../core/utils/result_pdf.dart';
import '../../../core/utils/save_file.dart';
import '../../../core/utils/student_number.dart';
import '../../../core/constants/user_role.dart';
import '../../../providers/auth_provider.dart';
import '../../../data/models/coursework.dart';
import '../../../data/models/result_document.dart';
import '../../../data/models/result_document_json.dart';
import '../../../data/models/school_bio.dart';
import '../../../data/models/signed_document.dart';
import '../../../data/models/student_record.dart';
import '../../../data/models/uhpab.dart';
import '../../../data/repositories/coursework_repository.dart';
import '../../../data/repositories/document_template_repository.dart';
import '../../../data/repositories/school_repository.dart';
import '../../../data/repositories/signed_document_repository.dart';
import '../../../data/repositories/student_bio_repository.dart';
import '../../../core/router/app_routes.dart';
import 'package:go_router/go_router.dart';
import '../../../data/repositories/uhpab_repository.dart';
import '../../../data/repositories/student_reentry_repository.dart';
import '../../../widgets/common/app_error_display.dart';
import '../../../widgets/common/app_loading_indicator.dart';

part 'result_document_form.dart';
part 'result_document_actions.dart';

/// Prepare, edit and save a result PDF, or keep it for signing. With
/// [existing] it edits a document already kept for signing instead.
class ResultDocumentScreen extends StatefulWidget {
  final StudentRecord? student;
  final SignedDocument? existing;
  const ResultDocumentScreen({super.key, this.student, this.existing})
      : assert(student != null || existing != null);

  @override
  State<ResultDocumentScreen> createState() => _ResultDocumentScreenState();
}

class _ResultDocumentScreenState extends State<ResultDocumentScreen> {
  final _templates = DocumentTemplateRepository();

  /// Saving the school template is the Registrar's alone (rules); anyone who
  /// may open this screen can still edit the wording and save a PDF.
  late final bool _canSaveTemplate =
      context.read<AuthProvider>().resolvedRole == UserRole.registrar;
  List<CourseworkEntry> _coursework = [];
  List<UhpabUnit> _uhpab = [];

  /// One line for each move of this person between student numbers.
  List<String> _history = [];
  DocumentTemplate? _template;

  /// Supplies the accreditation line.
  SchoolBio _school = const SchoolBio();
  ResultDocument? _document;

  /// The year and semester of a result slip, or null for a transcript.
  (int, int)? _only;

  /// Whether anything has been typed since the document was filled in.
  bool _edited = false;

  /// Counts refills, so that the form fields take the new text.
  int _version = 0;
  AppFailure? _error;
  bool _busy = false;

  @override
  void initState() {
    super.initState();
    _load();
  }

  void _fill() {
    _document = ResultDocument.build(
      student: widget.student!,
      template: _template!,
      coursework: _coursework,
      uhpab: _uhpab,
      issued: DateFormat('d MMMM yyyy').format(DateTime.now()),
      only: _only,
      school: _school,
      history: _history,
    );
    _edited = false;
    _version++;
  }

  Future<void> _choose((int, int)? only) async {
    if (!await _confirmDiscard() || !mounted) {
      // Puts the picker back on the document that is still shown.
      if (mounted) setState(() => _version++);
      return;
    }
    setState(() {
      _only = only;
      _fill();
    });
  }

  Future<void> _savePdf() async {
    final existing = widget.existing;
    final kind = existing != null
        ? existing.kind
        : _only == null
            ? 'transcript'
            : 'results_Y${_only!.$1}S${_only!.$2}';
    final number = existing?.studentNumber ?? widget.student!.studentNumber;
    final logo = (await SchoolRepository().fetchBio()).logo;
    final photo = await StudentBioRepository()
        .officialPhoto(StudentNumber.bioKey(number));
    if (!mounted) return;
    await saveToPhone(
      context,
      '${kind}_${StudentNumber.bioKey(number)}.pdf',
      resultPdf(
        _document!,
        logo: logo,
        photo: photo,
      ),
    );
  }

  /// Keeps the document for signing (or saves the edit of a kept one), which
  /// clears every signature on it.
  Future<void> _keepForSigning() async {
    final messenger = ScaffoldMessenger.of(context);
    final router = GoRouter.of(context);
    final document = _document!;
    final existing = widget.existing;
    final repository = SignedDocumentRepository();
    final account = context.read<AuthProvider>().staffAccount;
    if (account == null) return;
    setState(() => _busy = true);
    try {
      if (existing != null) {
        await repository.edit(
          existing,
          title: document.title,
          content: document.toJsonText(),
          editorName: account.name,
          editorPosition: account.positionLabel,
        );
        _edited = false;
        if (mounted) router.pop();
      } else {
        final student = widget.student!;
        final id = await repository.create(
          kind: _only == null ? 'transcript' : 'result_slip',
          studentNumber: student.studentNumber,
          studentName: student.name,
          title: document.title,
          content: document.toJsonText(),
          createdByName: account.name,
          createdByPosition: account.positionLabel,
        );
        _edited = false;
        if (mounted) router.pushReplacement(AppRoutes.signedDocument, extra: id);
      }
    } on AppFailure catch (e) {
      messenger.showSnackBar(SnackBar(content: Text(e.message)));
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _saveTemplate() async {
    final messenger = ScaffoldMessenger.of(context);
    final document = _document!;
    final values = {
      ...document.wording,
      // Comes from the school's codes each time.
      'accreditation': '',
      _only == null ? 'transcriptTitle' : 'slipTitle': document.title,
    };
    setState(() => _busy = true);
    try {
      await _templates.save(values);
      _template = DocumentTemplate.fromMap(values);
      messenger.showSnackBar(
        const SnackBar(content: Text('Saved as the school template.')),
      );
    } on AppFailure catch (e) {
      messenger.showSnackBar(SnackBar(content: Text(e.message)));
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  /// A change to the document's text.
  void _change(VoidCallback apply) {
    apply();
    if (!_edited) setState(() => _edited = true);
  }

  @override
  Widget build(BuildContext context) {
    final document = _document;
    return PopScope(
      canPop: !_edited,
      onPopInvokedWithResult: (didPop, _) async {
        if (didPop) return;
        final navigator = Navigator.of(context);
        if (await _confirmDiscard() && mounted) navigator.pop();
      },
      child: Scaffold(
        appBar: AppBar(
          title: Text(widget.existing == null
              ? 'Slip and transcript'
              : 'Edit document'),
        ),
        body: _error != null
            ? AppErrorDisplay(failure: _error!, onRetry: _load)
            : document == null
                ? const AppLoadingIndicator()
                : SingleChildScrollView(
                    padding: const EdgeInsets.all(16),
                    child: _buildForm(document),
                  ),
        bottomNavigationBar: document == null || _error != null
            ? null
            : SafeArea(
                child: Padding(
                  padding: const EdgeInsets.all(12),
                  child: Row(
                    children: [
                      Expanded(
                        child: OutlinedButton.icon(
                          onPressed: _savePdf,
                          icon: const Icon(Icons.picture_as_pdf),
                          label: const Text('Save PDF'),
                        ),
                      ),
                      const SizedBox(width: 12),
                      Expanded(
                        child: ElevatedButton.icon(
                          onPressed: _busy ? null : _keepForSigning,
                          icon: const Icon(Icons.draw),
                          label: Text(widget.existing == null
                              ? 'Keep for signing'
                              : 'Save changes'),
                        ),
                      ),
                    ],
                  ),
                ),
              ),
      ),
    );
  }
}

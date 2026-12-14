import 'dart:async';

import 'package:go_router/go_router.dart';
import 'package:material_ui/material_ui.dart';

import '../../../core/errors/app_failure.dart';
import '../../../core/utils/student_number.dart';
import '../../../core/utils/student_number_suggester.dart';
import '../../../data/models/intake.dart';
import '../../../data/models/reentry.dart';
import '../../../data/models/student_record.dart';
import '../../../data/repositories/intake_repository.dart';
import '../../../data/repositories/student_number_repository.dart';
import '../../../data/repositories/student_reentry_repository.dart';
import '../../../data/repositories/student_repository.dart';
import '../../../widgets/common/app_loading_indicator.dart';
import 'reentry_confirm_dialog.dart';
import 'reentry_form.dart';

/// The re-entry sheet: a held student gets a new record and student number.
/// For a pushback the reason is pre-filled from what publishing logged, the
/// set is the next junior one (15 becomes 15.5) and the intake is the one with
/// the junior set. The Registrar types or confirms the intake, set, class and
/// number. Fees, coursework, attendance, discipline and placements start
/// fresh; exam attempts carry over.
class ReentrySheetScreen extends StatefulWidget {
  final StudentRecord student;
  const ReentrySheetScreen({super.key, required this.student});

  @override
  State<ReentrySheetScreen> createState() => _ReentrySheetScreenState();
}

class _ReentrySheetScreenState extends State<ReentrySheetScreen> {
  final _repository = StudentReentryRepository();
  final _reason = TextEditingController();
  final _set = TextEditingController();
  final _number = TextEditingController();

  List<Intake>? _intakes;
  String? _intake;
  int? _year;
  int? _semester;

  /// Set once the Registrar picks a class, so a suggestion never overrides it.
  bool _classTouched = false;
  String? _classNote;
  Timer? _classTimer;
  bool _loadFailed = false;
  bool _busy = false;
  String? _error;

  StudentRecord get _s => widget.student;
  ReentryKind get _kind => ReentryKind.forStatus(_s.status)!;

  @override
  void initState() {
    super.initState();
    _set.addListener(_scheduleClassSuggestion);
    _load();
  }

  @override
  void dispose() {
    _classTimer?.cancel();
    _reason.dispose();
    _set.dispose();
    _number.dispose();
    super.dispose();
  }

  Future<void> _load() async {
    try {
      final intakes = await IntakeRepository().watchAll().first;
      String? reason;
      if (_kind == ReentryKind.pushback) {
        reason = await _repository.latestLoggedReason(_s.personKey, 'pushback');
      }
      if (!mounted) return;
      final status = ReentryRules.statusOf(_s, intakes);
      setState(() {
        _intakes = intakes;
        _intake = status.intake?.id;
        final held = ReentryRules.suggestClass(from: _s, peers: const []);
        _year = held.year;
        _semester = held.semester;
        _classNote = 'Suggested from where this record was held.';
        _reason.text = reason ??
            (_kind == ReentryKind.pushback
                ? 'Pushed back.'
                : _s.leaveReason ?? 'Returned from leave.');
        final current = _s.setNumber;
        if (_kind == ReentryKind.pushback && current != null) {
          _set.text = Intake.formatSet(ReentryRules.nextSet(current));
        }
      });
      await _suggestNumber();
    } on Object {
      if (mounted) setState(() => _loadFailed = true);
    }
  }

  /// A moment after the set changes, suggests the class the junior set's
  /// students are in now, unless the Registrar has already chosen one.
  void _scheduleClassSuggestion() {
    if (_classTouched) return;
    _classTimer?.cancel();
    _classTimer = Timer(const Duration(milliseconds: 400), _suggestClass);
  }

  Future<void> _suggestClass() async {
    final typed = num.tryParse(_set.text.trim());
    if (typed == null || typed < 1 || _classTouched) return;
    final junior = ReentryRules.juniorSetOf(typed);
    try {
      final peers = await StudentRepository().inSet(junior);
      if (!mounted || _classTouched) return;
      final now = num.tryParse(_set.text.trim());
      if (now == null || ReentryRules.juniorSetOf(now) != junior) return;
      final pick = ReentryRules.suggestClass(from: _s, peers: peers);
      setState(() {
        _year = pick.year;
        _semester = pick.semester;
        _classNote = pick.fromPeers
            ? 'Suggested from the active students of Set $junior.'
            : 'Suggested from where this record was held.';
      });
    } on AppFailure {
      // The class stays as it is; the Registrar can still choose it.
    }
  }

  /// The next free number for the chosen intake and track.
  Future<void> _suggestNumber() async {
    final intake = _intake;
    if (intake == null) return;
    var lead = '';
    try {
      lead = StudentNumber.leadFromFormats(
          await StudentNumberRepository().load());
    } on AppFailure {
      // No format to take a school code from: the prefix is built without it.
    }
    final prefix = StudentNumberSuggester.prefixFor(
      intake: intake,
      track: _s.programType,
      lead: lead,
    );
    try {
      final existing = await StudentRepository().numbersWithPrefix(prefix);
      if (mounted && _intake == intake) {
        setState(() => _number.text =
            StudentNumberSuggester.suggest(prefix, existing));
      }
    } on AppFailure {
      // The Registrar can still type the number.
    }
  }

  Future<void> _submit() async {
    final set = num.tryParse(_set.text.trim());
    final intake = _intake;
    final year = _year;
    final semester = _semester;
    if (intake == null || year == null || semester == null) {
      setState(() => _error = 'Choose the intake and the class.');
      return;
    }
    if (set == null || set < 1) {
      setState(() => _error = 'Type the set, for example 16 or 15.5.');
      return;
    }
    if (_reason.text.trim().length < 2) {
      setState(() => _error = 'Type the reason.');
      return;
    }
    final confirmed = await confirmReentry(
      context,
      student: _s,
      number: StudentNumber.normalize(_number.text),
      set: set,
      year: year,
      semester: semester,
    );
    if (confirmed != true || !mounted) return;
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      await _repository.reenter(
        from: _s,
        newNumber: _number.text,
        intake: intake,
        setNumber: set,
        year: year,
        semester: semester,
        reason: _reason.text.trim(),
      );
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(content: Text('${_s.name} re-entered as ${_number.text}.')),
      );
      context.pop();
    } on SentForApproval catch (e) {
      // Queued, not an error: leave the form so it cannot be sent twice.
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(content: Text(e.message)),
      );
      context.pop();
    } on AppFailure catch (e) {
      if (mounted) setState(() => _error = e.message);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final intakes = _intakes;
    return Scaffold(
      appBar: AppBar(title: Text('Re-entry: ${_kind.label}')),
      body: _loadFailed
          ? const Padding(
              padding: EdgeInsets.all(16),
              child: Text('Could not load the intakes. Go back and try again.'),
            )
          : intakes == null
              ? const AppLoadingIndicator()
              : ReentryForm(
                  student: _s,
                  intakes: intakes,
                  reason: _reason,
                  setController: _set,
                  number: _number,
                  intake: _intake,
                  year: _year,
                  semester: _semester,
                  classNote: _classTouched ? null : _classNote,
                  error: _error,
                  busy: _busy,
                  onIntakeChanged: _onIntakeChanged,
                  onYearChanged: _onYearChanged,
                  onSemesterChanged: _onSemesterChanged,
                  onSubmit: _submit,
                ),
    );
  }

  void _onIntakeChanged(String? v) {
    final intakes = _intakes;
    if (intakes == null) return;
    setState(() {
      _intake = v;
      final set = intakes
          .where((i) => i.id == v)
          .map((i) => i.setFor(_s.programType))
          .firstOrNull;
      if (_kind == ReentryKind.returnFromLeave && set != null) {
        _set.text = Intake.formatSet(set);
      }
    });
    _suggestNumber();
  }

  void _onYearChanged(int? v) => setState(() {
        _classTouched = true;
        _year = v;
        _semester = 1;
      });

  void _onSemesterChanged(int? v) => setState(() {
        _classTouched = true;
        _semester = v;
      });
}

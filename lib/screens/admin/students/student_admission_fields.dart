// ignore_for_file: invalid_use_of_protected_member

part of 'admin_students_screen.dart';

/// The intake, number prefix and set fields on the admission form. The number
/// is suggested from the intake and track (one more than the highest under the
/// prefix); the Registrar can change the prefix, the number and the set.
extension _StudentAdmissionFields on _AdminStudentsScreenState {
  Intake? get _selectedIntake =>
      _openIntakes.where((i) => i.id == _selectedIntakeId).firstOrNull;

  Widget _buildIntakeFields() {
    return StreamBuilder<List<Intake>>(
      stream: _intakes,
      builder: (context, snap) {
        if (snap.hasError) {
          return const Text('Could not load the intakes.');
        }
        final all = snap.data;
        if (all == null) return const LinearProgressIndicator();
        _openIntakes = [
          for (final intake in all)
            if (intake.isAdmitting) intake,
        ];
        if (_openIntakes.isEmpty) {
          return const Text(
            'No intake is open for admission. Open one under Intakes first.',
          );
        }
        return DropdownButtonFormField<String>(
          initialValue: _selectedIntake?.id,
          decoration: const InputDecoration(labelText: 'Intake'),
          items: [
            for (final intake in _openIntakes)
              DropdownMenuItem(value: intake.id, child: Text(intake.label)),
          ],
          onChanged: (id) {
            setState(() => _selectedIntakeId = id);
            _refreshAdmissionDefaults();
          },
        );
      },
    );
  }

  /// The number prefix, a button to suggest again, and the set.
  List<Widget> _buildNumberFields() => [
        AppTextField(
          controller: _prefixController,
          label: 'Number prefix (before the running number)',
          onChanged: (_) => _suggestNumber(),
        ),
        const SizedBox(height: 12),
        AppTextField(
          controller: _studentNumberController,
          label: 'Student number',
        ),
        Align(
          alignment: Alignment.centerLeft,
          child: TextButton.icon(
            onPressed: _suggestNumber,
            icon: const Icon(Icons.refresh),
            label: const Text('Suggest the next number'),
          ),
        ),
        AppTextField(
          controller: _setController,
          label: 'Set (optional)',
          keyboardType: const TextInputType.numberWithOptions(decimal: true),
        ),
      ];

  /// A new intake or track: fills the prefix, the set from the intake, and a
  /// suggested number.
  Future<void> _refreshAdmissionDefaults() async {
    final intake = _selectedIntake;
    final track = _selectedTrack;
    if (intake == null || track == null) return;
    final set = intake.setFor(track);
    _setController.text = set == null ? '' : Intake.formatSet(set);
    final lead = await _schoolNumberLead();
    if (!mounted) return;
    _prefixController.text = StudentNumberSuggester.prefixFor(
      intake: intake.label,
      track: track,
      lead: lead,
    );
    await _suggestNumber();
  }

  /// The school's own code from the formats its Registrar set; blank if none
  /// or unreadable (the Registrar can type any prefix).
  Future<String> _schoolNumberLead() async {
    try {
      return StudentNumber.leadFromFormats(
          await StudentNumberRepository().load());
    } on AppFailure {
      return '';
    }
  }

  /// Puts the next free number under the prefix in the number field.
  Future<void> _suggestNumber() async {
    final prefix = _prefixController.text.trim();
    if (prefix.isEmpty) return;
    try {
      final existing = await _repository.numbersWithPrefix(prefix);
      // The prefix may have changed while waiting.
      if (!mounted || prefix != _prefixController.text.trim()) return;
      setState(() {
        _studentNumberController.text =
            StudentNumberSuggester.suggest(prefix, existing);
      });
    } on AppFailure catch (e) {
      if (mounted) setState(() => _error = e);
    }
  }

  /// The set as typed: null if blank; throws if it is not a number from 1.
  num? _parseSet() {
    final text = _setController.text.trim();
    if (text.isEmpty) return null;
    final value = num.tryParse(text);
    if (value == null || value < 1 || value > 999) {
      throw const UnknownFailure('The set must be a number from 1 to 999.');
    }
    return value;
  }
}

import 'package:flutter/services.dart';
import 'package:material_ui/material_ui.dart';
import 'package:provider/provider.dart';

import '../../../providers/student_provider.dart';
import '../../../widgets/common/auth_scaffold.dart';
import 'student_start_widgets.dart';

/// A 6 digit PIN box, hidden as it is typed.
class PinField extends StatelessWidget {
  final TextEditingController controller;
  final String label;
  final String? Function(String?)? validator;

  const PinField({
    super.key,
    required this.controller,
    required this.label,
    this.validator,
  });

  @override
  Widget build(BuildContext context) {
    return TextFormField(
      controller: controller,
      obscureText: true,
      keyboardType: TextInputType.number,
      inputFormatters: [
        FilteringTextInputFormatter.digitsOnly,
        LengthLimitingTextInputFormatter(6),
      ],
      decoration: InputDecoration(labelText: label),
      validator: validator,
    );
  }
}

String? sixDigits(String? v) =>
    (v == null || !RegExp(r'^[0-9]{6}$').hasMatch(v)) ? 'Enter 6 digits' : null;

/// First PIN: 6 digits, typed twice. Only the Worker keeps it.
class StudentSetPinView extends StatefulWidget {
  const StudentSetPinView({super.key});

  @override
  State<StudentSetPinView> createState() => _StudentSetPinViewState();
}

class _StudentSetPinViewState extends State<StudentSetPinView> {
  final _formKey = GlobalKey<FormState>();
  final _pin = TextEditingController();
  final _again = TextEditingController();

  @override
  void dispose() {
    _pin.dispose();
    _again.dispose();
    super.dispose();
  }

  Future<void> _submit() async {
    if (!_formKey.currentState!.validate()) return;
    await context.read<StudentProvider>().setPin(_pin.text);
  }

  @override
  Widget build(BuildContext context) {
    final student = context.watch<StudentProvider>();
    return AuthScaffold(
      title: 'School App Student Access',
      child: Form(
        key: _formKey,
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            const StartHeading('Set your PIN'),
            const SizedBox(height: 8),
            const Text(
              'Choose a 6 digit PIN. You will enter it each time you sign in. '
              'Do not share it.',
              textAlign: TextAlign.center,
            ),
            const SizedBox(height: 24),
            PinField(controller: _pin, label: 'PIN', validator: sixDigits),
            const SizedBox(height: 16),
            PinField(
              controller: _again,
              label: 'Enter the PIN again',
              validator: (v) => v != _pin.text ? 'The PINs do not match' : null,
            ),
            if (student.lastError != null) StartError(student.lastError!),
            const SizedBox(height: 24),
            ElevatedButton(
              onPressed: student.isBusy ? null : _submit,
              child: const Text('Save PIN'),
            ),
            const StudentSignOutButton(),
          ],
        ),
      ),
    );
  }
}

/// A returning student: sign-in, then the PIN. Five wrong PINs lock the
/// account for 15 minutes.
class StudentEnterPinView extends StatefulWidget {
  const StudentEnterPinView({super.key});

  @override
  State<StudentEnterPinView> createState() => _StudentEnterPinViewState();
}

class _StudentEnterPinViewState extends State<StudentEnterPinView> {
  final _formKey = GlobalKey<FormState>();
  final _pin = TextEditingController();

  @override
  void dispose() {
    _pin.dispose();
    super.dispose();
  }

  Future<void> _submit() async {
    if (!_formKey.currentState!.validate()) return;
    await context.read<StudentProvider>().submitPin(_pin.text);
    if (mounted) _pin.clear();
  }

  @override
  Widget build(BuildContext context) {
    final student = context.watch<StudentProvider>();
    return AuthScaffold(
      title: 'School App Student Access',
      child: Form(
        key: _formKey,
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            const StartHeading('Enter your PIN'),
            const SizedBox(height: 24),
            PinField(controller: _pin, label: 'PIN', validator: sixDigits),
            if (student.lastError != null) StartError(student.lastError!),
            if (student.isLocked && student.lastError == null) ...[
              const SizedBox(height: 8),
              const Text(
                'Too many tries. Try again in 15 minutes, or contact the '
                'Registrar.',
                textAlign: TextAlign.center,
              ),
            ],
            const SizedBox(height: 24),
            ElevatedButton(
              onPressed: student.isBusy ? null : _submit,
              child: const Text('Continue'),
            ),
            TextButton(
              onPressed: student.isBusy ? null : student.startPinReset,
              child: const Text('Forgot PIN?'),
            ),
            const StudentSignOutButton(),
          ],
        ),
      ),
    );
  }
}

import 'package:material_ui/material_ui.dart';
import 'package:provider/provider.dart';

import '../../../providers/student_provider.dart';
import '../../../widgets/common/auth_scaffold.dart';
import '../../../widgets/forms/app_text_field.dart';
import 'student_start_widgets.dart';

/// Forgotten PIN: five details, checked together by the Worker. A match
/// clears the PIN, and a new one is set next.
class StudentResetPinView extends StatefulWidget {
  const StudentResetPinView({super.key});

  @override
  State<StudentResetPinView> createState() => _StudentResetPinViewState();
}

class _StudentResetPinViewState extends State<StudentResetPinView> {
  final _formKey = GlobalKey<FormState>();
  final _number = TextEditingController();
  final _names = TextEditingController();
  final _dob = TextEditingController();
  final _set = TextEditingController();
  final _guardian = TextEditingController();

  @override
  void dispose() {
    for (final c in [_number, _names, _dob, _set, _guardian]) {
      c.dispose();
    }
    super.dispose();
  }

  Future<void> _pickDate() async {
    final now = DateTime.now();
    final picked = await showDatePicker(
      context: context,
      initialDate: DateTime(now.year - 20),
      firstDate: DateTime(1940),
      lastDate: now,
      helpText: 'Your date of birth',
    );
    if (picked != null) {
      _dob.text = '${picked.year.toString().padLeft(4, '0')}-'
          '${picked.month.toString().padLeft(2, '0')}-'
          '${picked.day.toString().padLeft(2, '0')}';
    }
  }

  Future<void> _submit() async {
    if (!_formKey.currentState!.validate()) return;
    await context.read<StudentProvider>().resetPin(
          studentNumber: _number.text,
          fullNames: _names.text,
          dateOfBirth: _dob.text,
          setNumber: int.parse(_set.text.trim()),
          guardian: _guardian.text,
        );
  }

  String? _required(String? v) =>
      (v == null || v.trim().isEmpty) ? 'Required' : null;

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
            const StartHeading('Forgot your PIN'),
            const SizedBox(height: 24),
            AppTextField(
              controller: _number,
              label: 'Student number',
              validator: _required,
            ),
            const SizedBox(height: 16),
            AppTextField(
              controller: _names,
              label: 'Full names',
              validator: _required,
            ),
            const SizedBox(height: 16),
            TextFormField(
              controller: _dob,
              readOnly: true,
              onTap: _pickDate,
              decoration: const InputDecoration(
                labelText: 'Date of birth',
                suffixIcon: Icon(Icons.calendar_today),
              ),
              validator: _required,
            ),
            const SizedBox(height: 16),
            TextFormField(
              controller: _set,
              keyboardType: TextInputType.number,
              decoration: const InputDecoration(
                labelText: 'Your set (a number, for example 6)',
              ),
              validator: (v) => int.tryParse((v ?? '').trim()) == null
                  ? 'Enter your set number'
                  : null,
            ),
            const SizedBox(height: 16),
            AppTextField(
              controller: _guardian,
              label: 'Parent or guardian full names',
              validator: _required,
            ),
            if (student.lastError != null) StartError(student.lastError!),
            const SizedBox(height: 24),
            ElevatedButton(
              onPressed: student.isBusy ? null : _submit,
              child: const Text('Reset PIN'),
            ),
            TextButton(
              onPressed: student.isBusy ? null : student.cancelPinReset,
              child: const Text('Back'),
            ),
          ],
        ),
      ),
    );
  }
}

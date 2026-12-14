import '../constants/academic_structure.dart';
import 'student_number.dart';

/// Suggests the next student number for an intake and track. A number looks
/// like `RCSN-JULY26-DNE-024`: the school's own code (set in its profile),
/// the intake, the track, then a running number. Nothing about
/// the prefix is fixed: the Registrar can type any prefix, and the suggestion
/// is the highest running number under it plus one. The Registrar can always
/// overwrite the suggestion.
class StudentNumberSuggester {
  StudentNumberSuggester._();

  /// Usual short codes for the tracks; only a starting point for the prefix.
  static const Map<ProgramType, String> trackCodes = {
    ProgramType.certificateNursing: 'CN',
    ProgramType.certificateMidwifery: 'CM',
    ProgramType.diplomaDirectNursing: 'DND',
    ProgramType.diplomaDirectMidwifery: 'DMD',
    ProgramType.diplomaExtensionNursing: 'DNE',
    ProgramType.diplomaExtensionMidwifery: 'DME',
  };

  /// `RCSN-JULY26-DNE-` for the school code `RCSN`, intake `JULY26` and a
  /// diploma extension nursing student. [lead] is the school's own code; a
  /// school that has not set one gets `JULY26-DNE-`, and the Registrar can type
  /// any prefix.
  static String prefixFor({
    required String intake,
    required ProgramType track,
    String lead = '',
  }) {
    final parts = [lead, intake, trackCodes[track] ?? '']
        .map((p) => p.trim().toUpperCase())
        .where((p) => p.isNotEmpty);
    return '${parts.join('-')}-';
  }

  /// The running number after [prefix] in [number]; null if [number] does not
  /// start with [prefix] or what follows is not all digits.
  static int? runningNumber(String number, String prefix) {
    final value = StudentNumber.normalize(number);
    final head = StudentNumber.normalize(prefix);
    if (!value.startsWith(head)) return null;
    final rest = value.substring(head.length);
    if (rest.isEmpty || !RegExp(r'^[0-9]+$').hasMatch(rest)) return null;
    return int.tryParse(rest);
  }

  /// [prefix] followed by the next running number: one more than the highest
  /// in [existing] under that prefix, or `001` for the first. The width of the
  /// running number follows the existing numbers (at least 3 digits).
  static String suggest(String prefix, Iterable<String> existing) {
    final head = StudentNumber.normalize(prefix);
    var highest = 0;
    var width = 3;
    for (final number in existing) {
      final n = runningNumber(number, head);
      if (n == null) continue;
      if (n > highest) highest = n;
      final digits = StudentNumber.normalize(number).length - head.length;
      if (digits > width) width = digits;
    }
    return '$head${(highest + 1).toString().padLeft(width, '0')}';
  }
}

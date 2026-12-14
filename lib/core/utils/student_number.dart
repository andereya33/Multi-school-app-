/// Student number formats: `#` digit, `@` letter, `*` either; others literal.
/// Any one may match; none set accepts any. Stored as `studentNumber`.
class StudentNumber {
  StudentNumber._();

  static const int maxFormats = 5;

  /// Upper case with no surrounding spaces.
  static String normalize(String input) => input.trim().toUpperCase();

  /// Required of every number; rules match.
  static final RegExp _wellFormed = RegExp(r'^[A-Z0-9][A-Z0-9/.\-]{2,29}$');

  static final RegExp _formatShape =
      RegExp(r'^[A-Z0-9#@*][A-Z0-9/.\-#@*]{2,29}$');

  static String? basicError(String input) {
    final value = normalize(input);
    if (value.isEmpty) return 'Please enter the student number.';
    if (!_wellFormed.hasMatch(value)) {
      return 'A student number is 3 to 30 letters and digits, which may '
          'include / . or - but no spaces.';
    }
    return null;
  }

  /// The school's own code at the front of its numbers, taken from the
  /// Registrar's formats: the first segment before a `-` in the first format
  /// whose first segment is plain text (`RCSN` from `RCSN-JULY##-CM-###`).
  /// Blank if no format gives one; the Registrar can type any prefix.
  static String leadFromFormats(List<String> formats) {
    for (final format in formats) {
      final parts = normalize(format).split('-');
      if (parts.length > 1 &&
          parts.first.isNotEmpty &&
          !RegExp(r'[#@*]').hasMatch(parts.first)) {
        return parts.first;
      }
    }
    return '';
  }

  /// Null if [format] can be saved.
  static String? formatError(String format) =>
      _formatShape.hasMatch(normalize(format))
          ? null
          : 'Use 3 to 30 characters: letters, digits, / . - and the symbols '
              '# @ *';

  static bool matches(String input, String format) {
    final pattern = normalize(format).split('').map((c) {
      switch (c) {
        case '#':
          return '[0-9]';
        case '@':
          return '[A-Z]';
        case '*':
          return '[A-Z0-9]';
        default:
          return RegExp.escape(c);
      }
    }).join();
    return RegExp('^$pattern\$').hasMatch(normalize(input));
  }

  /// Null if [input] is acceptable under [formats].
  static String? errorFor(String input, List<String> formats) {
    final basic = basicError(input);
    if (basic != null) return basic;
    if (formats.isEmpty || formats.any((f) => matches(input, f))) return null;
    return 'That student number is not in the school\'s format: '
        '${formats.join(' or ')} (# digit, @ letter, * either).';
  }

  /// Bio doc id; payment codes have no `_`, so no clashes.
  static String bioKey(String number) => number.contains('/')
      ? number.replaceAll('/', '_')
      : 'N_$number';
}

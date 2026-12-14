import 'package:flutter_test/flutter_test.dart';
import 'package:rcsn_mobile_app/core/constants/academic_structure.dart';
import 'package:rcsn_mobile_app/core/utils/student_number.dart';
import 'package:rcsn_mobile_app/core/utils/student_number_suggester.dart';
import 'package:rcsn_mobile_app/data/models/intake.dart';

void main() {
  group('StudentNumberSuggester', () {
    const prefix = 'ADM-JAN26-CN-';

    test('suggests the number after the highest under the prefix', () {
      expect(
        StudentNumberSuggester.suggest(prefix, ['ADM-JAN26-CN-009']),
        'ADM-JAN26-CN-010',
      );
      expect(
        StudentNumberSuggester.suggest(prefix, [
          'ADM-JAN26-CN-002',
          'ADM-JAN26-CN-009',
          'ADM-JAN26-CN-004',
        ]),
        'ADM-JAN26-CN-010',
      );
    });

    test('the first in a new intake or track is 001', () {
      expect(StudentNumberSuggester.suggest(prefix, const []), 'ADM-JAN26-CN-001');
      expect(
        StudentNumberSuggester.suggest(
          'ADM-JULY26-CN-',
          ['ADM-JAN26-CN-009', 'ADM-JULY26-DNE-030'],
        ),
        'ADM-JULY26-CN-001',
      );
    });

    test('ignores numbers whose end is not a running number', () {
      expect(
        StudentNumberSuggester.suggest(prefix, [
          'ADM-JAN26-CN-007',
          'ADM-JAN26-CN-X1',
          'ADM-JAN26-CN-',
        ]),
        'ADM-JAN26-CN-008',
      );
    });

    test('is not case sensitive and keeps the width of the numbers', () {
      expect(
        StudentNumberSuggester.suggest('adm-jan26-cn-', ['ADM-JAN26-CN-0099']),
        'ADM-JAN26-CN-0100',
      );
      expect(
        StudentNumberSuggester.suggest(prefix, ['ADM-JAN26-CN-999']),
        'ADM-JAN26-CN-1000',
      );
    });

    test('works with any prefix, since no part is fixed', () {
      expect(StudentNumberSuggester.suggest('X/2027/', ['X/2027/041']), 'X/2027/042');
    });

    test('builds the usual prefix from the intake and track', () {
      expect(
        StudentNumberSuggester.prefixFor(
          intake: 'JULY26',
          track: ProgramType.diplomaExtensionNursing,
          lead: 'adm',
        ),
        'ADM-JULY26-DNE-',
      );
      // No school code set yet: nothing is built in.
      expect(
        StudentNumberSuggester.prefixFor(
          intake: 'JULY26',
          track: ProgramType.diplomaExtensionNursing,
        ),
        'JULY26-DNE-',
      );
      expect(
        StudentNumberSuggester.prefixFor(
          intake: 'july26',
          track: ProgramType.certificateMidwifery,
          lead: 'rcsn',
        ),
        'RCSN-JULY26-CM-',
      );
    });

    test("takes the school's code from the Registrar's formats", () {
      expect(StudentNumber.leadFromFormats(['RCSN-JULY##-CM-###']), 'RCSN');
      expect(StudentNumber.leadFromFormats(['@@-#-###', 'abc-##']), 'ABC');
      expect(StudentNumber.leadFromFormats(['###/@@']), '');
      expect(StudentNumber.leadFromFormats(const []), '');
    });

    test('every track has a code', () {
      for (final track in ProgramType.values) {
        expect(StudentNumberSuggester.trackCodes[track], isNotEmpty);
      }
    });
  });

  group('Intake', () {
    test('nursing and midwifery share the certificate series', () {
      expect(SetSeries.of(ProgramType.certificateNursing), SetSeries.certificate);
      expect(SetSeries.of(ProgramType.certificateMidwifery), SetSeries.certificate);
      expect(SetSeries.of(ProgramType.diplomaDirectNursing), SetSeries.diplomaDirect);
      expect(SetSeries.of(ProgramType.diplomaDirectMidwifery), SetSeries.diplomaDirect);
      expect(SetSeries.of(ProgramType.diplomaExtensionNursing), SetSeries.diplomaExtension);
      expect(SetSeries.of(ProgramType.diplomaExtensionMidwifery), SetSeries.diplomaExtension);
    });

    test('reads the set for a track from the series', () {
      final intake = Intake.fromMap('JULY26', {
        'label': 'JULY26',
        'admissionOpen': true,
        'uhpabVerified': false,
        'sets': {'certificate': 15, 'diplomaDirect': 7},
      });
      expect(intake.setFor(ProgramType.certificateNursing), 15);
      expect(intake.setFor(ProgramType.certificateMidwifery), 15);
      expect(intake.setFor(ProgramType.diplomaDirectNursing), 7);
      expect(intake.setFor(ProgramType.diplomaExtensionNursing), isNull);
    });

    test('a verified intake is closed for good', () {
      final open = Intake.fromMap('A', {'admissionOpen': true, 'uhpabVerified': false});
      final closed = Intake.fromMap('B', {'admissionOpen': false, 'uhpabVerified': false});
      final verified = Intake.fromMap('C', {'admissionOpen': false, 'uhpabVerified': true});
      expect(open.isAdmitting, isTrue);
      expect(closed.isAdmitting, isFalse);
      expect(closed.canReopen, isTrue);
      expect(verified.isAdmitting, isFalse);
      expect(verified.canReopen, isFalse);
    });

    test('labels are upper case with no spaces, 2 to 20 characters', () {
      expect(Intake.normalizeLabel(' july 26 '), 'JULY26');
      expect(Intake.normalizeLabel('Jan-27'), 'JAN-27');
      expect(Intake.normalizeLabel('A'), isNull);
      expect(Intake.normalizeLabel('-JAN'), isNull);
      expect(Intake.normalizeLabel('JAN/27'), isNull);
      expect(Intake.normalizeLabel('A' * 21), isNull);
    });

    test('shows a set as a whole number or x.5', () {
      expect(Intake.formatSet(15), '15');
      expect(Intake.formatSet(15.0), '15');
      expect(Intake.formatSet(15.5), '15.5');
    });
  });
}

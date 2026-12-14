import 'dart:convert';
import 'package:flutter_test/flutter_test.dart';
import 'package:rcsn_mobile_app/core/utils/initials.dart';
import 'package:rcsn_mobile_app/core/utils/result_pdf.dart';
import 'package:rcsn_mobile_app/data/models/result_document.dart';
import 'package:rcsn_mobile_app/data/models/signed_document.dart';

void main() {
  group('initialsOf', () {
    test('first letter of each word, upper case', () {
      expect(initialsOf('Mary Ann Okello'), 'MAO');
      expect(initialsOf('  grace   akello '), 'GA');
      expect(initialsOf('Registrar'), 'R');
    });

    test('words that do not start with a letter add nothing', () {
      expect(initialsOf('(Dr.) Jane - Doe'), 'JD');
      expect(initialsOf(''), '');
      expect(initialsOf('   '), '');
    });

    test('at most five, and non-English letters count', () {
      expect(initialsOf('a b c d e f g'), 'ABCDE');
      expect(initialsOf('\u00c9dith \u00c9lise'), '\u00c9\u00c9');
    });
  });

  group('signatures', () {
    test('a new signature is typed and carries initials', () {
      final written = const DocumentSignature(
        uid: 'u1',
        name: 'Mary Ann Okello',
        position: 'Deputy Registrar',
      ).toWrite();
      expect(written['initials'], 'MAO');
      expect(written['type'], 'typed');
      expect(written.keys.toSet(), {
        'uid', 'name', 'position', 'initials', 'type', 'signedAt',
      });
    });

    test('an earlier signature is sent back with only the fields it had', () {
      final old = DocumentSignature.fromMap({
        'uid': 'u1',
        'name': 'Reg',
        'position': 'Registrar',
        'signedAt': null,
      });
      expect(old.initials, isNull);
      expect(old.type, isNull);
      expect(old.toKeep().keys.toSet(), {'uid', 'name', 'position', 'signedAt'});
      expect(old.printedName, 'Reg');

      final newer = DocumentSignature.fromMap({
        'uid': 'u1',
        'name': 'Reg Okello',
        'position': 'Registrar',
        'initials': 'RO',
        'type': 'typed',
        'signedAt': null,
      });
      expect(newer.type, SignatureType.typed);
      expect(newer.toKeep()['initials'], 'RO');
      expect(newer.toKeep()['type'], 'typed');
      expect(newer.printedName, 'Reg Okello (RO)');
    });

    test('an unknown type is not read as typed or drawn', () {
      expect(SignatureType.fromWire('scribble'), isNull);
      expect(SignatureType.fromWire('drawn'), SignatureType.drawn);
    });
  });

  group('stamps', () {
    test('a preparer\'s stamp carries initials and the typed type', () {
      final stamp = DocumentStamp.mine(
        uid: 'u2',
        name: 'Grace Akello',
        position: 'Deputy Registrar',
      );
      final written = stamp.toWrite({'type': 'typed'});
      expect(written['initials'], 'GA');
      expect(written['type'], 'typed');
      expect(written.keys.toSet(), {
        'uid', 'name', 'position', 'initials', 'type', 'at',
      });
    });

    test('a boss\'s mark carries mark, not type', () {
      final written = DocumentStamp.mine(
        uid: 'u1',
        name: 'Reg Okello',
        position: 'Registrar',
      ).toWrite({'mark': 'verified'});
      expect(written['mark'], 'verified');
      expect(written.containsKey('type'), isFalse);
    });

    test('prints on one line, with the date when there is one', () {
      final stamp = DocumentStamp(
        uid: 'u2',
        name: 'Grace Akello',
        position: 'Deputy Registrar',
        initials: 'GA',
        at: DateTime(2026, 12, 8),
      );
      expect(stamp.line(), 'Grace Akello (GA), Deputy Registrar, 8 Dec 2026');
      expect(
        const DocumentStamp(
          uid: 'u',
          name: 'N',
          position: 'P',
          initials: 'N',
        ).line(),
        'N (N), P',
      );
    });

    test('a document kept before stamps has none', () {
      final d = SignedDocument.fromMap('d1', {'kind': 'result_slip'});
      expect(d.preparedBy, isNull);
      expect(d.verifiedBy, isNull);
      final stamped = SignedDocument.fromMap('d2', {
        'preparedBy': {
          'uid': 'u2',
          'name': 'Grace Akello',
          'position': 'Deputy Registrar',
          'initials': 'GA',
          'type': 'typed',
        },
      });
      expect(stamped.preparedBy!.initials, 'GA');
    });
  });

  group('the PDF', () {
    test('prints who prepared and verified it under the signatures', () {
      final text = latin1.decode(resultPdf(
        ResultDocument(
          wording: {'schoolName': 'School App', 'footer': 'Footer.'},
          title: 'Slip',
          details: [],
          sections: [],
        ),
        signatures: [
          (name: 'Reg Okello (RO)', position: 'Registrar', date: DateTime(2026, 12, 8)),
        ],
        marks: [
          'Prepared by: Grace Akello (GA), Deputy Registrar',
          'Verified by: Reg Okello (RO), Registrar',
        ],
      ));
      // The PDF escapes parentheses.
      expect(text, contains(r'Signed by: Reg Okello \(RO\)'));
      expect(text, contains(r'Prepared by: Grace Akello \(GA\)'));
      expect(text, contains(r'Verified by: Reg Okello \(RO\)'));
    });
  });
}

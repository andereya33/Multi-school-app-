import 'dart:convert';
import 'package:flutter_test/flutter_test.dart';
import 'package:rcsn_mobile_app/core/utils/result_pdf.dart';
import 'package:rcsn_mobile_app/data/models/result_document.dart';
import 'package:rcsn_mobile_app/data/models/result_document_json.dart';
import 'package:rcsn_mobile_app/data/models/signed_document.dart';

SignedDocument doc({
  String? signerUid,
  List<String> signedBy = const [],
  SignedDocumentStatus status = SignedDocumentStatus.draft,
}) =>
    SignedDocument(
      id: 'd1',
      kind: 'result_slip',
      studentNumber: 'X',
      studentName: 'Student',
      title: 'Slip',
      content: '{}',
      status: status,
      createdBy: 'reg',
      signerUid: signerUid,
      signatures: [
        for (final uid in signedBy)
          DocumentSignature(uid: uid, name: uid, position: 'P'),
      ],
    );

ResultDocument sample() => ResultDocument(
      wording: {
        'schoolName': 'School App',
        'signatory1': 'Registrar',
        'signatory2': 'Principal',
        'footer': 'Not valid without stamp.',
      },
      title: 'Semester Result Slip',
      details: [ResultDetail('Name', 'Mary'), ResultDetail('Date issued', '1 Jan')],
      sections: [
        ResultSection(
          heading: 'Year 1, Semester 1',
          summary: 'GPA: 3.50',
          rows: [
            ResultRow(
              unit: 'Anatomy',
              coursework: '30',
              uhpab: '70',
              grade: 'A',
              points: '4.0',
            ),
          ],
        ),
      ],
    );

void main() {
  group('document text round trip', () {
    test('keeps wording, details, rows and summary', () {
      final back = ResultDocumentJson.fromJsonText(sample().toJsonText());
      expect(back.title, 'Semester Result Slip');
      expect(back.wording['schoolName'], 'School App');
      expect(back.details.map((d) => '${d.label}=${d.value}'),
          ['Name=Mary', 'Date issued=1 Jan']);
      expect(back.sections.single.heading, 'Year 1, Semester 1');
      expect(back.sections.single.summary, 'GPA: 3.50');
      expect(back.sections.single.rows.single.unit, 'Anatomy');
      expect(back.sections.single.rows.single.points, '4.0');
    });

    test('missing parts come back empty', () {
      final back = ResultDocumentJson.fromJsonText('{}');
      expect(back.title, '');
      expect(back.sections, isEmpty);
    });
  });

  group('who has signed', () {
    test('registrar alone: release needs the registrar\'s signature', () {
      expect(doc().isFullySigned('reg'), isFalse);
      expect(doc(signedBy: ['reg']).isFullySigned('reg'), isTrue);
    });

    test('with a signer, both must sign', () {
      expect(doc(signerUid: 'p', signedBy: ['reg']).isFullySigned('reg'),
          isFalse);
      expect(doc(signerUid: 'p', signedBy: ['p']).isFullySigned('reg'),
          isFalse);
      expect(doc(signerUid: 'p', signedBy: ['reg', 'p']).isFullySigned('reg'),
          isTrue);
    });

    test('statuses read from their wire names', () {
      expect(SignedDocumentStatus.fromWire('awaiting_signature'),
          SignedDocumentStatus.awaitingSignature);
      expect(SignedDocumentStatus.fromWire('released').label, 'Released');
      expect(SignedDocumentStatus.fromWire('nonsense'),
          SignedDocumentStatus.draft);
    });
  });

  group('printed signatures', () {
    String pdf({List<PrintedSignature>? signatures}) =>
        latin1.decode(resultPdf(sample(), signatures: signatures));

    test('without signatures the page keeps the lines to sign by hand', () {
      expect(pdf(), contains('______'));
    });

    test('with signatures it prints name, position and date, no lines', () {
      final text = pdf(signatures: [
        (name: 'Ann Reg', position: 'Academic Registrar', date: DateTime(2026, 12, 6)),
        (name: 'Pat Principal', position: 'Principal', date: DateTime(2026, 12, 7)),
      ]);
      expect(text, contains('Signed by: Ann Reg'));
      expect(text, contains('Position: Academic Registrar'));
      expect(text, contains('Date signed: 6 December 2026'));
      expect(text, contains('Signed by: Pat Principal'));
      expect(text, isNot(contains('______')));
      expect(text, contains('Not valid without stamp.'));
    });
  });
}

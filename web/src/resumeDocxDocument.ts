import type { ResumeEntry, WorkerProfile } from "taskgame-client";
import {
  Document,
  HeadingLevel,
  ImageRun,
  Packer,
  Paragraph,
  Table,
  TableCell,
  TableRow,
  TextRun,
  WidthType,
} from "docx";

type PhotoUrl = (photoId: string) => string;

function period(entry: ResumeEntry): string {
  const end = entry.end?.trim() ? entry.end.trim() : "至今";
  return `${entry.start || "—"} ～ ${end}`;
}

export function splitResumeLines(value: string): string[] {
  return value.replace(/\r\n?/g, "\n").split("\n");
}

function valueRuns(value: string): TextRun[] {
  const lines = splitResumeLines(value || "未填写");
  return lines.flatMap((line, index) => {
    const runs: TextRun[] = [];
    if (index > 0) runs.push(new TextRun({ break: 1 }));
    if (line) runs.push(new TextRun(line));
    return runs;
  });
}

function labelValue(label: string, value: string): Paragraph {
  return new Paragraph({
    children: [new TextRun({ text: label, bold: true }), ...valueRuns(value)],
    spacing: { after: 80 },
  });
}

function factCell(label: string, value: string): TableCell {
  return new TableCell({
    children: [
      new Paragraph({
        children: [new TextRun({ text: label, bold: true, size: 18, color: "666666" })],
        spacing: { after: 40 },
      }),
      new Paragraph({ children: [new TextRun({ text: value || "—", size: 22 })] }),
    ],
    margins: { top: 90, bottom: 90, left: 110, right: 110 },
  });
}

function factsTable(facts: Array<[string, string]>): Table {
  const rows: TableRow[] = [];
  for (let i = 0; i < facts.length; i += 3) {
    rows.push(
      new TableRow({
        children: facts.slice(i, i + 3).map(([label, value]) => factCell(label, value)),
      }),
    );
  }
  return new Table({ width: { size: 100, type: WidthType.PERCENTAGE }, rows });
}

function sectionTitle(text: string): Paragraph {
  return new Paragraph({
    heading: HeadingLevel.HEADING_2,
    children: [new TextRun(text)],
    spacing: { before: 220, after: 90 },
  });
}

async function photoParagraphs(profile: WorkerProfile, photoUrl?: PhotoUrl): Promise<Paragraph[]> {
  if (!photoUrl || profile.photos.length === 0) return [];
  const images = await Promise.all(
    profile.photos.map(async (photo) => {
      try {
        const response = await fetch(photoUrl(photo.id));
        if (!response.ok) return null;
        return new ImageRun({
          data: new Uint8Array(await response.arrayBuffer()),
          transformation: { width: 220, height: 165 },
          type: "jpg",
        });
      } catch {
        return null;
      }
    }),
  );
  const usable = images.filter((image): image is ImageRun => Boolean(image));
  if (usable.length === 0) return [];
  return [sectionTitle("个人照片"), ...usable.map((image) => new Paragraph({ children: [image], spacing: { after: 100 } }))];
}

export async function buildResumeDocument(profile: WorkerProfile, photoUrl?: PhotoUrl): Promise<Document> {
  const title = profile.legal_name || profile.nickname || "服务者";
  const facts: Array<[string, string]> = [
    ["姓名", profile.legal_name],
    ["昵称", profile.nickname],
    ["性别", profile.gender],
    ["户口所在地", profile.hukou],
    ["身份证号", profile.id_number],
    ["年龄", profile.age > 0 ? `${profile.age} 岁` : ""],
    ["联系方式", profile.contact],
  ];

  const children: Array<Paragraph | Table> = [
    new Paragraph({
      heading: HeadingLevel.HEADING_1,
      children: [new TextRun(`${title}的简历`)],
      spacing: { after: 180 },
    }),
    sectionTitle("基本信息"),
    factsTable(facts),
    sectionTitle("个人介绍"),
    labelValue("", profile.introduction),
    sectionTitle("特长说明"),
    labelValue("", profile.specialty),
    sectionTitle("工作经历"),
  ];

  if (profile.resume.length === 0) {
    children.push(new Paragraph({ children: [new TextRun("暂无工作经历")] }));
  } else {
    profile.resume.forEach((entry) => {
      children.push(
        new Paragraph({
          children: [new TextRun({ text: period(entry), bold: true })],
          spacing: { before: 120, after: 60 },
        }),
      );
      if (entry.description?.trim()) children.push(labelValue("", entry.description));
      children.push(labelValue("雇主是否愿意协助确认：", entry.employer_willing ? "愿意" : "不方便"));
      if (entry.employer_willing && entry.employer_phone) {
        children.push(labelValue("雇主电话 ", entry.employer_phone));
      }
    });
  }

  children.push(...(await photoParagraphs(profile, photoUrl)));

  if (profile.extra?.trim()) {
    children.push(sectionTitle("其它补充"), labelValue("", profile.extra));
  }

  return new Document({
    styles: {
      default: {
        document: { run: { font: "Microsoft YaHei", size: 22 } },
      },
    },
    sections: [
      {
        properties: {
          page: { margin: { top: 720, right: 720, bottom: 720, left: 720 } },
        },
        children,
      },
    ],
  });
}

export async function buildResumeBlob(profile: WorkerProfile, photoUrl?: PhotoUrl): Promise<Blob> {
  return Packer.toBlob(await buildResumeDocument(profile, photoUrl));
}

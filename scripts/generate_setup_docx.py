#!/usr/bin/env python3
"""由繁體中文 Markdown 操作手冊產生可填寫的 Word 文件。"""

from __future__ import annotations

import re
import sys
from datetime import datetime
from pathlib import Path
from zoneinfo import ZoneInfo

from docx import Document
from docx.enum.section import WD_SECTION
from docx.enum.style import WD_STYLE_TYPE
from docx.enum.table import WD_CELL_VERTICAL_ALIGNMENT
from docx.enum.text import WD_ALIGN_PARAGRAPH
from docx.oxml import OxmlElement
from docx.oxml.ns import qn
from docx.shared import Cm, Inches, Pt, RGBColor


專案根目錄 = Path(__file__).resolve().parents[1]
來源文件 = 專案根目錄 / "docs" / "USER_SETUP_GUIDE.md"
預設輸出 = Path("/workspace/shared/downloads/SPA01_Firebase_操作與密鑰整理手冊.docx")


def 設定字型(run, 字型="Microsoft JhengHei", 大小=None, 粗體=None, 顏色=None):
    run.font.name = 字型
    run._element.rPr.rFonts.set(qn("w:eastAsia"), 字型)
    if 大小 is not None:
        run.font.size = Pt(大小)
    if 粗體 is not None:
        run.bold = 粗體
    if 顏色 is not None:
        run.font.color.rgb = RGBColor(*顏色)


def 設定儲存格底色(cell, 色碼):
    tc_pr = cell._tc.get_or_add_tcPr()
    shading = tc_pr.find(qn("w:shd"))
    if shading is None:
        shading = OxmlElement("w:shd")
        tc_pr.append(shading)
    shading.set(qn("w:fill"), 色碼)


def 加入頁碼(paragraph):
    paragraph.alignment = WD_ALIGN_PARAGRAPH.CENTER
    run = paragraph.add_run("第 ")
    設定字型(run, 大小=9, 顏色=(90, 90, 90))
    begin = OxmlElement("w:fldChar")
    begin.set(qn("w:fldCharType"), "begin")
    instruction = OxmlElement("w:instrText")
    instruction.set(qn("xml:space"), "preserve")
    instruction.text = "PAGE"
    end = OxmlElement("w:fldChar")
    end.set(qn("w:fldCharType"), "end")
    run._r.extend([begin, instruction, end])
    tail = paragraph.add_run(" 頁")
    設定字型(tail, 大小=9, 顏色=(90, 90, 90))


def 套用文件樣式(document):
    section = document.sections[0]
    section.top_margin = Cm(1.8)
    section.bottom_margin = Cm(1.8)
    section.left_margin = Cm(2.0)
    section.right_margin = Cm(2.0)

    normal = document.styles["Normal"]
    normal.font.name = "Microsoft JhengHei"
    normal._element.rPr.rFonts.set(qn("w:eastAsia"), "Microsoft JhengHei")
    normal.font.size = Pt(10.5)
    normal.paragraph_format.space_after = Pt(5)
    normal.paragraph_format.line_spacing = 1.18

    for name, size, color in (
        ("Title", 26, (31, 54, 99)),
        ("Heading 1", 18, (31, 54, 99)),
        ("Heading 2", 14, (47, 84, 150)),
        ("Heading 3", 12, (69, 95, 135)),
    ):
        style = document.styles[name]
        style.font.name = "Microsoft JhengHei"
        style._element.rPr.rFonts.set(qn("w:eastAsia"), "Microsoft JhengHei")
        style.font.size = Pt(size)
        style.font.color.rgb = RGBColor(*color)
        style.font.bold = True

    if "程式碼" not in [style.name for style in document.styles]:
        code_style = document.styles.add_style("程式碼", WD_STYLE_TYPE.PARAGRAPH)
        code_style.font.name = "Consolas"
        code_style._element.rPr.rFonts.set(qn("w:eastAsia"), "Microsoft JhengHei")
        code_style.font.size = Pt(8.5)
        code_style.paragraph_format.left_indent = Cm(0.45)
        code_style.paragraph_format.right_indent = Cm(0.25)
        code_style.paragraph_format.space_before = Pt(3)
        code_style.paragraph_format.space_after = Pt(6)

    header = section.header.paragraphs[0]
    header.text = "SPA01 作業版｜GitHub、Firebase 與部署操作手冊"
    header.alignment = WD_ALIGN_PARAGRAPH.RIGHT
    for run in header.runs:
        設定字型(run, 大小=8.5, 顏色=(100, 100, 100))
    加入頁碼(section.footer.paragraphs[0])


def 加入提示框(document, 標題, 內容, 顏色="FFF4CC"):
    table = document.add_table(rows=1, cols=1)
    table.autofit = True
    cell = table.cell(0, 0)
    設定儲存格底色(cell, 顏色)
    paragraph = cell.paragraphs[0]
    title_run = paragraph.add_run(f"{標題}\n")
    設定字型(title_run, 大小=11, 粗體=True, 顏色=(120, 53, 15))
    body_run = paragraph.add_run(內容)
    設定字型(body_run, 大小=9.5, 顏色=(90, 45, 10))
    document.add_paragraph()


def 套用行內格式(paragraph, text):
    parts = re.split(r"(`[^`]+`|\*\*[^*]+\*\*)", text)
    for part in parts:
        if not part:
            continue
        if part.startswith("`") and part.endswith("`"):
            run = paragraph.add_run(part[1:-1])
            設定字型(run, 字型="Consolas", 大小=9, 顏色=(126, 34, 34))
        elif part.startswith("**") and part.endswith("**"):
            run = paragraph.add_run(part[2:-2])
            設定字型(run, 粗體=True)
        else:
            run = paragraph.add_run(part)
            設定字型(run)


def 加入程式碼(document, lines):
    paragraph = document.add_paragraph(style="程式碼")
    paragraph.paragraph_format.keep_together = True
    run = paragraph.add_run("\n".join(lines))
    設定字型(run, 字型="Consolas", 大小=8.5, 顏色=(35, 35, 35))
    p_pr = paragraph._p.get_or_add_pPr()
    shading = OxmlElement("w:shd")
    shading.set(qn("w:fill"), "F2F5FA")
    p_pr.append(shading)


def 解析表格列(line):
    return [cell.strip() for cell in line.strip().strip("|").split("|")]


def 加入表格(document, rows, 是否密鑰表=False):
    if not rows:
        return
    table = document.add_table(rows=1, cols=len(rows[0]))
    table.style = "Table Grid"
    table.autofit = True
    for index, value in enumerate(rows[0]):
        cell = table.rows[0].cells[index]
        cell.text = value
        cell.vertical_alignment = WD_CELL_VERTICAL_ALIGNMENT.CENTER
        設定儲存格底色(cell, "1F3663")
        for run in cell.paragraphs[0].runs:
            設定字型(run, 大小=9.5, 粗體=True, 顏色=(255, 255, 255))

    for row_values in rows[1:]:
        cells = table.add_row().cells
        for index, value in enumerate(row_values):
            cell = cells[index]
            placeholder = "〔請填寫〕" if 是否密鑰表 and index == 1 and not value else value
            cell.text = placeholder
            cell.vertical_alignment = WD_CELL_VERTICAL_ALIGNMENT.CENTER
            if 是否密鑰表 and index == 1:
                cell.width = Inches(4.7)
                if "不要貼完整私鑰" in placeholder:
                    設定儲存格底色(cell, "FFE2E2")
                else:
                    設定儲存格底色(cell, "FFFBEA")
            for run in cell.paragraphs[0].runs:
                設定字型(run, 大小=9)
        if 是否密鑰表:
            table.rows[-1].height = Cm(0.9)
    document.add_paragraph()


def 產生文件(markdown_text):
    document = Document()
    套用文件樣式(document)
    document.core_properties.title = "SPA01 Firebase 操作與密鑰整理手冊"
    document.core_properties.subject = "GitHub、Firebase Auth、Firestore、Hosting 與環境變數操作"
    document.core_properties.author = "SPA01 作業版"

    title = document.add_paragraph(style="Title")
    title.alignment = WD_ALIGN_PARAGRAPH.CENTER
    title_run = title.add_run("SPA01 作業版")
    設定字型(title_run, 大小=28, 粗體=True, 顏色=(31, 54, 99))
    subtitle = document.add_paragraph()
    subtitle.alignment = WD_ALIGN_PARAGRAPH.CENTER
    subtitle_run = subtitle.add_run("GitHub、Firebase、部署操作與密鑰整理手冊")
    設定字型(subtitle_run, 大小=18, 粗體=True, 顏色=(47, 84, 150))
    date = document.add_paragraph()
    date.alignment = WD_ALIGN_PARAGRAPH.CENTER
    臺灣日期 = datetime.now(ZoneInfo("Asia/Taipei")).date().isoformat()
    date_run = date.add_run(f"更新日期：{臺灣日期}（臺灣時間）")
    設定字型(date_run, 大小=10, 顏色=(100, 100, 100))
    document.add_paragraph()
    加入提示框(
        document,
        "重要安全提醒",
        "填寫完成後，請把這份 Word 另存到 Git repository 以外的受保護位置。"
        "Firebase Service Account 私鑰、GitHub Token、密碼與 2FA 驗證碼不可貼入本文件或聊天。",
        "FFF0D6",
    )
    document.add_page_break()

    lines = markdown_text.splitlines()
    index = 0
    in_code = False
    code_lines = []
    current_heading = ""
    skipped_title = False

    while index < len(lines):
        raw = lines[index]
        line = raw.rstrip()

        if line.startswith("```"):
            if in_code:
                加入程式碼(document, code_lines)
                code_lines = []
                in_code = False
            else:
                in_code = True
            index += 1
            continue
        if in_code:
            code_lines.append(line)
            index += 1
            continue

        if line.startswith("# ") and not skipped_title:
            skipped_title = True
            index += 1
            continue
        if line.startswith("更新日期："):
            index += 1
            continue

        heading_match = re.match(r"^(#{2,4})\s+(.+)$", line)
        if heading_match:
            level = min(len(heading_match.group(1)) - 1, 3)
            current_heading = heading_match.group(2)
            document.add_heading(current_heading, level=level)
            if current_heading == "密鑰與設定整理表":
                加入提示框(
                    document,
                    "建議做法",
                    "這一節可直接貼上 Firebase Web App 設定。填寫後請另存私人副本；"
                    "不要將填寫後的文件提交到 GitHub。",
                    "E7F0FF",
                )
            index += 1
            continue

        if line.startswith("|") and index + 1 < len(lines) and re.match(r"^\|?[\s:|-]+\|", lines[index + 1]):
            rows = [解析表格列(line)]
            index += 2
            while index < len(lines) and lines[index].strip().startswith("|"):
                rows.append(解析表格列(lines[index]))
                index += 1
            加入表格(document, rows, 是否密鑰表=current_heading == "密鑰與設定整理表")
            continue

        checkbox = re.match(r"^- \[([ xX])\]\s+(.+)$", line)
        if checkbox:
            paragraph = document.add_paragraph(style="List Bullet")
            套用行內格式(paragraph, f"{'☒' if checkbox.group(1).lower() == 'x' else '☐'} {checkbox.group(2)}")
            index += 1
            continue

        bullet = re.match(r"^-\s+(.+)$", line)
        if bullet:
            paragraph = document.add_paragraph(style="List Bullet")
            套用行內格式(paragraph, bullet.group(1))
            index += 1
            continue

        numbered = re.match(r"^\d+\.\s+(.+)$", line)
        if numbered:
            paragraph = document.add_paragraph(style="List Number")
            套用行內格式(paragraph, numbered.group(1))
            index += 1
            continue

        if not line.strip():
            index += 1
            continue

        paragraph = document.add_paragraph()
        套用行內格式(paragraph, line)
        index += 1

    return document


def main():
    output = Path(sys.argv[1]).expanduser().resolve() if len(sys.argv) > 1 else 預設輸出
    output.parent.mkdir(parents=True, exist_ok=True)
    markdown_text = 來源文件.read_text(encoding="utf-8")
    document = 產生文件(markdown_text)
    document.save(output)
    print(output)


if __name__ == "__main__":
    main()


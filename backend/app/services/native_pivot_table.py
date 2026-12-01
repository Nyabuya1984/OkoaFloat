"""Create a native Excel PivotTable with LibreOffice Calc's DataPilot engine."""

import os
import shutil
import subprocess


_UNO_SCRIPT = r"""
import os
import shutil
import subprocess
import sys
import tempfile
import time
import zipfile

import uno

workbook_path = os.path.abspath(sys.argv[1])
pipe_name = "okoa-pivot-" + os.urandom(12).hex()
profile_dir = tempfile.mkdtemp(prefix="okoa-lo-profile-")
process = subprocess.Popen(
    [
        "soffice", "--headless", "--nologo", "--nodefault", "--norestore",
        "-env:UserInstallation=" + uno.systemPathToFileUrl(profile_dir),
        "--accept=pipe,name=" + pipe_name + ";urp;StarOffice.ServiceManager",
    ],
    stdout=subprocess.DEVNULL,
    stderr=subprocess.DEVNULL,
)

try:
    local_context = uno.getComponentContext()
    resolver = local_context.ServiceManager.createInstanceWithContext(
        "com.sun.star.bridge.UnoUrlResolver", local_context
    )
    context = None
    for _ in range(100):
        try:
            context = resolver.resolve(
                "uno:pipe,name=" + pipe_name + ";urp;StarOffice.ComponentContext"
            )
            break
        except Exception:
            if process.poll() is not None:
                raise RuntimeError("LibreOffice exited before its automation service started")
            time.sleep(0.1)
    if context is None:
        raise RuntimeError("LibreOffice automation service did not start")

    desktop = context.ServiceManager.createInstanceWithContext(
        "com.sun.star.frame.Desktop", context
    )
    document = desktop.loadComponentFromURL(
        uno.systemPathToFileUrl(workbook_path), "_blank", 0, ()
    )
    try:
        sheets = document.Sheets
        source_sheet = sheets.getByName("Pivot Data")
        pivot_sheet = sheets.getByName("Pivot Analysis")
        source_sheet_index = sheets.getElementNames().index("Pivot Data")
        cursor = source_sheet.createCursor()
        cursor.gotoEndOfUsedArea(True)
        source_range = cursor.getRangeAddress()
        has_registration_rows = source_range.EndRow >= 1
        if not has_registration_rows:
            pivot_sheet.getCellRangeByName("A1").setString(
                "No registrations match the selected date range."
            )
        else:
            tables = pivot_sheet.getDataPilotTables()
            descriptor = tables.createDataPilotDescriptor()
            address = uno.createUnoStruct("com.sun.star.table.CellRangeAddress")
            address.Sheet = source_sheet_index
            address.StartColumn = 0
            address.StartRow = 0
            address.EndColumn = source_range.EndColumn
            address.EndRow = source_range.EndRow
            descriptor.setSourceRange(address)
            fields = descriptor.getDataPilotFields()
            for name, orientation in (
                ("Representative", "ROW"),
                ("Agent category", "COLUMN"),
                ("Registration status", "COLUMN"),
                ("Registration ID", "DATA"),
                ("Performance date", "PAGE"),
            ):
                fields.getByName(name).Orientation = uno.Enum(
                    "com.sun.star.sheet.DataPilotFieldOrientation", orientation
                )
            fields.getByName("Registration ID").Function = uno.Enum(
                "com.sun.star.sheet.GeneralFunction", "COUNT"
            )
            destination = uno.createUnoStruct("com.sun.star.table.CellAddress")
            destination.Sheet = sheets.getElementNames().index("Pivot Analysis")
            destination.Column = 0
            destination.Row = 0
            tables.insertNewByName("RegistrationPerformancePivot", destination, descriptor)

        document.store()
    finally:
        document.close(True)
finally:
    process.terminate()
    try:
        process.wait(timeout=10)
    except subprocess.TimeoutExpired:
        process.kill()
        process.wait(timeout=10)
    shutil.rmtree(profile_dir, ignore_errors=True)

if has_registration_rows:
    with zipfile.ZipFile(workbook_path) as workbook:
        if not any(name.startswith("xl/pivotTables/pivotTable") for name in workbook.namelist()):
            raise RuntimeError("Excel workbook is missing its native PivotTable")
"""


def add_native_registration_pivot(workbook_path):
    """Add a real interactive Excel PivotTable to a prepared XLSX workbook."""
    executable = "/usr/bin/python3"
    if not os.path.exists(executable) or not shutil.which("soffice"):
        raise RuntimeError("Native Excel PivotTable support is unavailable.")
    try:
        result = subprocess.run(
            [executable, "-c", _UNO_SCRIPT, workbook_path],
            check=False,
            capture_output=True,
            text=True,
            timeout=120,
        )
    except subprocess.TimeoutExpired as error:
        raise RuntimeError("Excel PivotTable generation timed out.") from error
    if result.returncode:
        detail = (result.stderr or result.stdout or "").strip()
        raise RuntimeError(
            f"Excel PivotTable generation failed: {detail[:500]}"
            if detail else "Excel PivotTable generation failed."
        )

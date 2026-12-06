import { useState, useRef } from 'react';
import { X, Upload, Download, FileSpreadsheet } from 'lucide-react';
import { downloadMasterExcelTemplate, parseMasterExcelFile } from '../utils/masterExcel';
import message from '../services/messageService';

export default function MasterImportModal({
  isOpen,
  onClose,
  title,
  templateConfig,
  onImportRows,
  onSuccess,
}) {
  const [selectedFile, setSelectedFile] = useState(null);
  const [parsedRows, setParsedRows] = useState([]);
  const [importing, setImporting] = useState(false);
  const [importResults, setImportResults] = useState(null);
  const [error, setError] = useState('');
  const fileInputRef = useRef(null);

  if (!isOpen) return null;

  const handleClose = () => {
    setSelectedFile(null);
    setParsedRows([]);
    setImportResults(null);
    setError('');
    if (fileInputRef.current) fileInputRef.current.value = '';
    onClose();
  };

  const handleDownloadTemplate = () => {
    try {
      downloadMasterExcelTemplate(templateConfig);
      message.success(`Downloaded ${templateConfig.fileName}`);
    } catch (err) {
      message.error(err.message || 'Failed to generate Excel template.');
    }
  };

  const handleFileChange = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;

    const ext = file.name.split('.').pop()?.toLowerCase();
    if (!['xlsx', 'xls', 'csv'].includes(ext)) {
      message.error('Please upload a valid Excel (.xlsx, .xls) or CSV file.');
      if (fileInputRef.current) fileInputRef.current.value = '';
      return;
    }

    try {
      const rows = await parseMasterExcelFile(file, templateConfig.columns);
      setSelectedFile(file);
      setParsedRows(rows);
      setImportResults(null);
      setError('');
    } catch (err) {
      setError(err.message || 'Failed to parse Excel file.');
      message.error(err.message || 'Failed to parse Excel file.');
      setSelectedFile(null);
      setParsedRows([]);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!selectedFile || parsedRows.length === 0) {
      message.error('Please select a valid Excel file first.');
      return;
    }

    try {
      setImporting(true);
      setImportResults(null);
      setError('');
      const res = await onImportRows(parsedRows);
      setImportResults(res);
      if (res?.importedCount > 0) {
        message.success(res.message || `Imported ${res.importedCount} record(s).`);
        if (onSuccess) onSuccess();
      } else if (res?.failedCount > 0) {
        message.warning(`0 imported, ${res.failedCount} row(s) skipped/failed.`);
      }
    } catch (err) {
      setError(err.message || 'Failed to import Excel data.');
      message.error(err.message || 'Failed to import Excel data.');
    } finally {
      setImporting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4 select-none">
      <div className="bg-white rounded-2xl max-w-2xl w-full max-h-[90vh] overflow-hidden border border-gray-100 shadow-2xl flex flex-col animate-scale-up">
        {/* Header */}
        <div className="p-5 border-b border-gray-100 flex justify-between items-center bg-gray-50">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-teal-50 border border-teal-100 text-teal-700 flex items-center justify-center">
              <FileSpreadsheet size={18} />
            </div>
            <div>
              <h3 className="text-lg font-black text-gray-900 tracking-tight leading-none">
                {title || 'Bulk Excel Import'}
              </h3>
              <p className="text-[11px] text-gray-500 mt-1">
                Download Excel template, fill data, and upload (.xlsx, .xls, .csv)
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={handleClose}
            className="p-1.5 bg-white hover:bg-gray-100 border border-gray-200 text-gray-500 rounded-md transition cursor-pointer"
          >
            <X size={18} />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto space-y-5 p-4 md:p-6">
          {/* Download Template Box */}
          <div className="flex items-center justify-between p-4 bg-teal-50 border border-teal-100 rounded-xl gap-3">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 bg-teal-100 rounded-xl flex items-center justify-center shrink-0">
                <Download size={18} className="text-teal-700" />
              </div>
              <div>
                <p className="font-bold text-sm text-gray-900">Download Excel Template (.xlsx)</p>
                <p className="text-xs text-gray-500">Includes formatted headers, sample row(s), and instructions</p>
              </div>
            </div>
            <button
              type="button"
              onClick={handleDownloadTemplate}
              className="px-4 py-2 bg-teal-700 hover:bg-teal-800 text-white rounded-md font-bold text-xs uppercase tracking-wider transition shadow-sm cursor-pointer shrink-0"
            >
              Download
            </button>
          </div>

          {/* Upload Form */}
          <form id="master-excel-import-form" onSubmit={handleSubmit} className="space-y-4">
            <div>
              <label className="block text-[10px] font-black uppercase tracking-wider text-gray-500 mb-2">
                Upload Filled Excel File
              </label>
              <input
                type="file"
                ref={fileInputRef}
                accept=".xlsx,.xls,.csv"
                onChange={handleFileChange}
                className="w-full px-4 py-3 bg-gray-50/50 border-2 border-dashed border-gray-200 rounded-xl text-sm font-semibold text-gray-800 file:mr-4 file:py-2 file:px-4 file:rounded-lg file:border-0 file:text-xs file:font-bold file:bg-teal-50 file:text-teal-700 hover:file:bg-teal-100 file:cursor-pointer cursor-pointer focus:outline-none focus:ring-2 focus:ring-teal-500/20 focus:border-teal-500 transition-all"
              />
              {selectedFile && (
                <p className="mt-2 text-xs text-gray-700 font-semibold flex items-center gap-2">
                  <span className="w-2 h-2 bg-teal-500 rounded-full" />
                  <span>Selected: {selectedFile.name} ({parsedRows.length} row{parsedRows.length === 1 ? '' : 's'} ready)</span>
                </p>
              )}
            </div>

            {error && (
              <div className="p-3 text-xs bg-rose-50 text-rose-700 rounded-xl border border-rose-200 font-semibold">
                {error}
              </div>
            )}

            {importResults && (
              <div className="p-4 rounded-xl bg-gray-50/50 border border-gray-200 space-y-3">
                <h4 className="font-extrabold text-[10px] text-gray-500 uppercase tracking-wide">Import Results</h4>
                <div className="grid gap-3 grid-cols-1 md:grid-cols-2">
                  <div className="p-3 bg-emerald-50 border border-emerald-100 text-emerald-700 rounded-xl text-center">
                    <div className="text-2xl font-black">{importResults.importedCount ?? 0}</div>
                    <div className="text-[10px] font-bold uppercase tracking-wider">Imported</div>
                  </div>
                  <div className="p-3 bg-rose-50 border border-rose-100 text-rose-700 rounded-xl text-center">
                    <div className="text-2xl font-black">{importResults.failedCount ?? 0}</div>
                    <div className="text-[10px] font-bold uppercase tracking-wider">Skipped / Failed</div>
                  </div>
                </div>
                {importResults.errors && importResults.errors.length > 0 && (
                  <div className="space-y-1.5">
                    <p className="text-[10px] font-bold text-gray-500 uppercase tracking-wide">Details:</p>
                    <div className="max-h-36 overflow-y-auto border border-rose-200 rounded-xl bg-rose-50/50 p-3 space-y-1">
                      {importResults.errors.map((err, i) => (
                        <div key={i} className="text-[11px] text-rose-700 font-medium">• {err}</div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}
          </form>

          {/* Instructions */}
          {templateConfig?.instructions?.length > 0 && (
            <div className="p-4 bg-blue-50 border border-blue-100 rounded-xl">
              <p className="text-[10px] font-bold text-blue-900 mb-2 uppercase tracking-wide">Instructions:</p>
              <ul className="space-y-1 text-xs text-blue-800 font-medium list-disc list-inside">
                {templateConfig.instructions.map((line, i) => (
                  <li key={i}>{line}</li>
                ))}
              </ul>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="p-4 border-t border-gray-100 flex items-center justify-end gap-3 bg-gray-50">
          <button
            type="button"
            onClick={handleClose}
            className="px-4 py-2 bg-white border border-gray-200 hover:bg-gray-100 text-gray-700 rounded-md font-bold text-xs cursor-pointer transition"
          >
            Close
          </button>
          <button
            type="submit"
            form="master-excel-import-form"
            disabled={importing || !selectedFile || parsedRows.length === 0}
            className="px-5 py-2 bg-teal-700 hover:bg-teal-800 text-white rounded-md font-bold text-xs cursor-pointer shadow transition flex items-center gap-1.5 disabled:opacity-50"
          >
            <Upload size={13} />
            <span>{importing ? 'Importing...' : 'Import Excel'}</span>
          </button>
        </div>
      </div>
    </div>
  );
}

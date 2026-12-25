import { materialAssetMimeType, materialDriveFileId, materialDriveFolderIds, withoutMaterialFile } from '@/lib/materials/materialFiles';

describe('material files', () => {
  it('uses the file name when the browser sends no type', () => {
    expect(materialAssetMimeType('', 'Data sheet.XLSX')).toBe('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    expect(materialAssetMimeType('application/octet-stream', 'a.docx')).toContain('wordprocessingml');
    expect(materialAssetMimeType('image/png', 'a.docx')).toBe('image/png');
    expect(materialAssetMimeType('', 'run.exe')).toBe('');
  });

  it('reads a Drive id only from Google links', () => {
    expect(materialDriveFileId('https://lh3.googleusercontent.com/u/0/d/abc_123-XYZ')).toBe('abc_123-XYZ');
    expect(materialDriveFileId('https://drive.google.com/file/d/abc_123-XYZ/view')).toBe('abc_123-XYZ');
    expect(materialDriveFileId('https://example.com/d/abc_123-XYZ')).toBeNull();
    expect(materialDriveFileId('nonsense')).toBeNull();
  });

  it('knows only the material folders', () => {
    const entry = (folderId: string) => ({ folderId, folderName: 'x' });
    const registry = {
      'drive-folder:company:material:m1:photos': entry('p1'),
      'drive-folder:company:material:m2:photos': entry('p2'),
      'drive-folder:customer:c1': entry('c1'),
    };
    expect(materialDriveFolderIds(registry, 'm1')).toEqual(['p1']);
  });

  it('takes one file out of a list', () => {
    const files = [{ url: 'a' }, { url: 'b' }];
    expect(withoutMaterialFile(files, 'a')).toEqual([{ url: 'b' }]);
    expect(withoutMaterialFile(files, 'c')).toBeNull();
    expect(withoutMaterialFile(null, 'a')).toBeNull();
  });
});

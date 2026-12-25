import 'dotenv/config';
import { auth } from '@/auth';
import { DELETE as deleteFile, GET as downloadFile } from '@/app/api/transactions/warehouse-transfers/[id]/files/[fileId]/route';
import { GET as listFiles, POST as uploadFiles } from '@/app/api/transactions/warehouse-transfers/[id]/files/route';
import { deleteFromDrive, uploadToDrive } from '@/lib/utils/googleDrive';
import { prisma, setupTestContext, teardownTestContext, TestContext } from './setup';

jest.mock('@/auth', () => ({ auth: jest.fn() }));
jest.mock('@/lib/utils/globalSettings', () => ({
  ...jest.requireActual('@/lib/utils/globalSettings'),
  getEffectiveGoogleDriveRootFolderId: jest.fn(async () => 'root'),
}));
jest.mock('@/lib/utils/googleDrive', () => {
  const stored = new Map<string, Buffer>();
  return {
    ...jest.requireActual('@/lib/utils/googleDrive'),
    uploadToDrive: jest.fn(async (bytes: Buffer) => {
      const id = `drive-${stored.size + 1}`;
      stored.set(id, bytes);
      return { id, viewerUrl: `https://drive.google.com/${id}` };
    }),
    downloadDriveFile: jest.fn(async (_companyId: string, id: string) => stored.get(id)!),
    deleteFromDrive: jest.fn(async (id: string) => void stored.delete(id)),
  };
});

describe('Signed documents of a warehouse transfer', () => {
  let ctx: TestContext;
  let transferId: string;

  const signIn = (permissions: string[], company = ctx.amfgiCompany) =>
    (auth as unknown as jest.Mock).mockResolvedValue({
      user: { id: ctx.admin.id, name: 'Store', isSuperAdmin: false, permissions, activeCompanyId: company.id },
    });
  const upload = (files: File[]) => {
    const body = new FormData();
    for (const file of files) body.append('files', file);
    return uploadFiles(new Request('http://localhost/api', { method: 'POST', body }), { params: Promise.resolve({ id: transferId }) });
  };
  const list = () => listFiles(new Request('http://localhost/api'), { params: Promise.resolve({ id: transferId }) });
  const one = (fileId: string) => ({ params: Promise.resolve({ id: transferId, fileId }) });
  const request = new Request('http://localhost/api');

  beforeAll(async () => {
    ctx = await setupTestContext();
    const transfer = await prisma.warehouseTransfer.create({
      data: {
        companyId: ctx.amfgiCompany.id,
        number: 7,
        date: new Date('2026-12-01'),
        sourceWarehouseName: 'Main',
        destinationWarehouseName: 'Site',
      },
    });
    transferId = transfer.id;
  });

  afterAll(async () => {
    await teardownTestContext();
    await prisma.$disconnect();
  });

  it('takes several files at once, keeps the good ones, and gives them back', async () => {
    signIn(['stock.warehouse_transfer.transfer']);
    const response = await upload([
      new File(['signed page'], 'WT-0007 signed.pdf', { type: 'application/pdf' }),
      new File(['photo'], 'photo.jpg', { type: 'image/jpeg' }),
      new File(['x'], 'run.exe'),
    ]);
    const { data } = await response.json();
    expect(response.status).toBe(200);
    expect(data.created).toHaveLength(2);
    expect(data.errors).toEqual([expect.objectContaining({ fileName: 'run.exe' })]);
    expect((uploadToDrive as jest.Mock).mock.calls[0][3].folderPath.map((step: { name: string }) => step.name)).toEqual([
      'Warehouse transfers',
      `WT-0007 - ${transferId}`,
    ]);

    signIn(['stock.warehouse_transfer.view']);
    const files = (await (await list()).json()).data.files as Array<{ id: string; fileName: string }>;
    expect(files.map((file) => file.fileName).sort()).toEqual(['WT-0007 signed.pdf', 'photo.jpg']);
    const signed = files.find((file) => file.fileName.endsWith('.pdf'))!;
    expect(await (await downloadFile(request, one(signed.id))).text()).toBe('signed page');
    expect((await upload([new File(['x'], 'a.pdf')])).status).toBe(403);
    expect((await deleteFile(request, one(signed.id))).status).toBe(403);

    signIn(['stock.warehouse_transfer.transfer'], ctx.kmCompany);
    expect((await list()).status).toBe(404);
    expect((await downloadFile(request, one(signed.id))).status).toBe(404);

    signIn(['stock.warehouse_transfer.transfer']);
    expect((await deleteFile(request, one(signed.id))).status).toBe(200);
    expect(deleteFromDrive).toHaveBeenCalledTimes(1);
    expect((await (await list()).json()).data.files).toHaveLength(1);
  });

  it('refuses no file, too many files, and a deleted transfer', async () => {
    signIn(['stock.warehouse_transfer.transfer']);
    expect((await upload([])).status).toBe(400);
    expect((await upload(Array.from({ length: 11 }, (_, i) => new File(['x'], `${i}.pdf`)))).status).toBe(400);
    await prisma.warehouseTransfer.update({ where: { id: transferId }, data: { deletedAt: new Date() } });
    expect((await list()).status).toBe(404);
    expect((await upload([new File(['x'], 'a.pdf')])).status).toBe(404);
  });
});

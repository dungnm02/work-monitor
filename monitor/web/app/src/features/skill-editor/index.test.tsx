import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError, getJson, postJson } from '../../api/client';
import { DialogHost, DialogProvider, type DialogRequest, useDialog } from '../../app/dialog';
import { ToastProvider } from '../../app/toast';

vi.mock('../../api/client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../api/client')>()),
  getJson: vi.fn(),
  postJson: vi.fn(),
}));

const getMock = vi.mocked(getJson);
const postMock = vi.mocked(postJson);

const SKILL = {
  ok: true,
  name: 'code-reviewer',
  version: 'v1-hash',
  title: '# Code reviewer',
  description: 'Review code',
  preamble: 'Lời dặn chung của skill',
  sections: [
    { heading: '## Quy trình', body: 'Bước 1\nBước 2', locked: false },
    { heading: '## Report status (Work Monitor)', body: 'Ghi trạng thái\n- done', locked: true },
  ],
};

function Opener({ request }: { request: DialogRequest }) {
  const { open } = useDialog();
  return (
    <button type="button" onClick={() => open(request)}>
      mở skill
    </button>
  );
}

function renderSkill() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <ToastProvider>
        <DialogProvider>
          <Opener request={{ kind: 'skill', name: 'code-reviewer' }} />
          <DialogHost />
        </DialogProvider>
      </ToastProvider>
    </QueryClientProvider>,
  );
}

async function openForm() {
  fireEvent.click(screen.getByText('mở skill'));
  return screen.findByLabelText('Description');
}

describe('SkillDialog', () => {
  beforeEach(() => {
    getMock.mockReset();
    getMock.mockResolvedValue(SKILL);
    postMock.mockReset();
    postMock.mockResolvedValue({ ok: true });
  });
  afterEach(() => cleanup());

  it('loads the skill and shows its description, preamble and editable sections', async () => {
    renderSkill();
    await openForm();

    expect(getMock).toHaveBeenCalledWith('/api/skill?name=code-reviewer', undefined, expect.anything());
    expect(screen.getByText('✎ code-reviewer')).toBeInTheDocument();
    expect(screen.getByLabelText('Description')).toHaveValue('Review code');
    expect(screen.getByLabelText('Lời dặn chung')).toHaveValue('Lời dặn chung của skill');
    expect(screen.getByLabelText('Quy trình')).toHaveValue('Bước 1\nBước 2');
  });

  it('shows the locked section read-only: no field, and the board reads it', async () => {
    renderSkill();
    await openForm();

    expect(screen.queryByLabelText(/Report status/)).toBeNull();
    expect(screen.queryByRole('textbox', { name: /Report status/ })).toBeNull();
    expect(screen.getByText('🔒 Report status (Work Monitor) — board đọc phần này, không sửa được')).toBeInTheDocument();
    expect(screen.getByText('Ghi trạng thái', { exact: false })).toBeInTheDocument();
  });

  it('saves with the same body as the old board and closes', async () => {
    renderSkill();
    await openForm();

    fireEvent.change(screen.getByLabelText('Description'), { target: { value: 'Review kỹ' } });
    fireEvent.change(screen.getByLabelText('Quy trình'), { target: { value: 'Bước mới' } });
    fireEvent.click(screen.getByRole('button', { name: 'Lưu' }));

    await waitFor(() => expect(postMock).toHaveBeenCalledTimes(1));
    expect(postMock).toHaveBeenCalledWith('/api/skill', {
      name: 'code-reviewer',
      version: 'v1-hash',
      description: 'Review kỹ',
      preamble: 'Lời dặn chung của skill',
      sections: [
        { heading: '## Quy trình', body: 'Bước mới' },
        { heading: '## Report status (Work Monitor)', body: 'Ghi trạng thái\n- done' },
      ],
    });
    await waitFor(() => expect(screen.queryByLabelText('Description')).toBeNull());
    expect(screen.getByRole('status')).toHaveTextContent('Đã lưu code-reviewer');
  });

  it('keeps the text and shows the reason when the file changed (409)', async () => {
    postMock.mockRejectedValueOnce(new ApiError(409, 'File đã đổi từ lúc mở form — mở lại để xem bản mới'));
    renderSkill();
    await openForm();

    fireEvent.change(screen.getByLabelText('Quy trình'), { target: { value: 'Bước mới' } });
    fireEvent.click(screen.getByRole('button', { name: 'Lưu' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('File đã đổi từ lúc mở form');
    expect(screen.getByLabelText('Quy trình')).toHaveValue('Bước mới');
    expect(screen.getByLabelText('Description')).toBeInTheDocument();
  });

  it('sends one save while a save is pending', async () => {
    let finish!: () => void;
    postMock.mockReturnValueOnce(new Promise((resolve) => (finish = () => resolve({ ok: true }))));
    renderSkill();
    await openForm();

    const save = screen.getByRole('button', { name: 'Lưu' });
    fireEvent.click(save);
    fireEvent.click(save);

    expect(save).toBeDisabled();
    expect(postMock).toHaveBeenCalledTimes(1);
    finish();
    await waitFor(() => expect(screen.queryByLabelText('Description')).toBeNull());
  });

  it('shows the server reason when the skill cannot be read', async () => {
    getMock.mockRejectedValueOnce(new ApiError(404, 'Không có agent code-reviewer'));
    renderSkill();
    fireEvent.click(screen.getByText('mở skill'));

    expect(await screen.findByText('Không có agent code-reviewer')).toBeInTheDocument();
    expect(within(document.body).queryByLabelText('Description')).toBeNull();
  });
});

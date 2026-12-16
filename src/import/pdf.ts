/**
 * Extração de texto de PDF 100% local (pdf.js no navegador). O arquivo e a senha nunca saem do aparelho;
 * a senha fica só na memória durante a leitura.
 */
import { rowsFromItems } from './text';
import { ImportError, type TextLine } from './types';

export async function pdfToLines(data: ArrayBuffer, password?: string): Promise<TextLine[]> {
  const pdfjs = await import('pdfjs-dist');
  if (!pdfjs.GlobalWorkerOptions.workerSrc) {
    pdfjs.GlobalWorkerOptions.workerSrc = (await import('pdfjs-dist/build/pdf.worker.min.mjs?url')).default;
  }
  const task = pdfjs.getDocument({ data: new Uint8Array(data), password });
  let doc;
  try {
    doc = await task.promise;
  } catch (e) {
    const err = e as { name?: string; code?: number };
    if (err.name === 'PasswordException') {
      throw new ImportError(err.code === 2 ? 'Senha incorreta.' : 'Este PDF tem senha.', err.code === 2 ? 'senha-incorreta' : 'senha');
    }
    throw new ImportError('Não foi possível abrir o PDF. O arquivo pode estar corrompido.');
  }
  const lines: TextLine[] = [];
  for (let p = 1; p <= doc.numPages; p++) {
    const page = await doc.getPage(p);
    const tc = await page.getTextContent();
    const items = tc.items
      .filter((i): i is typeof i & { str: string; transform: number[] } => 'str' in i)
      .map((i) => ({ str: i.str, x: i.transform[4], y: i.transform[5] }));
    lines.push(...rowsFromItems(p, items));
  }
  await task.destroy();
  return lines;
}

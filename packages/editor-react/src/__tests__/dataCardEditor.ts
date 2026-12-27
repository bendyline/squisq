import { Editor } from '@tiptap/core';
import StarterKit from '@tiptap/starter-kit';
import { DataCardExtension } from '../dataCard/DataCardExtension';
import { HeadingWithTemplate } from '../TemplateAnnotation';
import { LinkWithTitle } from '../WysiwygEditor';
import { trackEditor } from './testEditors';

/** An editor that claims data cards, over HTML `content`. */
export function dataCardEditor(content: string): Editor {
  return trackEditor(
    new Editor({
      extensions: [
        StarterKit.configure({ heading: false }),
        HeadingWithTemplate.configure({ levels: [1, 2, 3, 4, 5, 6] }),
        LinkWithTitle.configure({ openOnClick: false, autolink: false }),
        DataCardExtension.configure({ mediaProvider: () => null, mediaRevision: () => 0 }),
      ],
      content,
    }),
  );
}

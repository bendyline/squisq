/**
 * Recursive dispatcher: looks at a schema node + value, chooses a
 * `ControlKind`, evaluates `hidden` rules, and renders the matching
 * read-only viewer.
 */

import { createContext, useContext } from 'react';
import {
  chooseControl,
  resolveFlag,
  resolveRef,
  type SquisqAnnotatedSchema,
} from '@bendyline/squisq/jsonForm';
import { VIEWERS, type ViewerProps } from './viewers';

export interface RenderNodeProps {
  value: unknown;
  schema: SquisqAnnotatedSchema;
  rootSchema: SquisqAnnotatedSchema;
  rootData: unknown;
  /**
   * When a parent group already wrote its own card chrome (e.g. a
   * card-stack item), suppress the nested group's outer title so the
   * UI doesn't double up on labels.
   */
  suppressTopGroupTitle?: boolean;
}

/** The schemas the current node is inside of. */
const OpenSchemas = createContext<readonly SquisqAnnotatedSchema[]>([]);

export function RenderNode(props: RenderNodeProps): React.ReactElement | null {
  const openSchemas = useContext(OpenSchemas);
  const resolved = resolveRef(props.schema, props.rootSchema) ?? props.schema;

  if (resolveFlag(resolved.squisq?.hidden, props.rootData)) return null;

  // A schema that refers to itself ends where the data does.
  if ((props.value === undefined || props.value === null) && openSchemas.includes(resolved)) {
    return <span className="squisq-jv-empty">—</span>;
  }

  const kind = chooseControl(resolved, props.rootSchema);
  const Viewer = VIEWERS[kind];
  const viewerProps: ViewerProps = {
    value: props.value,
    schema: resolved,
    rootSchema: props.rootSchema,
    rootData: props.rootData,
  };
  if (kind === 'group' || kind === 'card') {
    // GroupViewer accepts an extra prop that RenderNode forwards.
    const Group = Viewer as React.ComponentType<ViewerProps & { suppressTitle?: boolean }>;
    return (
      <OpenSchemas.Provider value={[...openSchemas, resolved]}>
        <Group {...viewerProps} suppressTitle={props.suppressTopGroupTitle} />
      </OpenSchemas.Provider>
    );
  }
  return <Viewer {...viewerProps} />;
}

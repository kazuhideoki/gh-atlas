import { useState } from "react";
import { ReactFlow } from "@xyflow/react";

export default function MapFlow({ nodes, onNodesChange, ...props }) {
  const [dragPositions, setDragPositions] = useState(null);
  function changeNodes(changes) {
    const positions = changes.filter((change) => change.type === "position");
    if (positions.length) {
      const dragging = positions.filter(
        (change) => change.dragging && change.position,
      );
      setDragPositions(
        dragging.length
          ? new Map(dragging.map(({ id, position }) => [id, position]))
          : null,
      );
    }
    if (changes.some((change) => change.type === "select"))
      onNodesChange(changes);
  }
  return (
    <ReactFlow
      {...props}
      nodes={
        dragPositions
          ? nodes.map((node) => {
              const position = dragPositions.get(node.id);
              return position ? { ...node, position, dragging: true } : node;
            })
          : nodes
      }
      onNodesChange={changeNodes}
    />
  );
}

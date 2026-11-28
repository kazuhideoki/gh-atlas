import React, { useId } from "react";
import { getBezierPath, Panel, useConnection } from "@xyflow/react";

export const dependencyArrow = {
  width: 26,
  height: 26,
  markerUnits: "userSpaceOnUse",
};

export function DependencyConnection({
  fromX,
  fromY,
  toX,
  toY,
  fromPosition,
  toPosition,
  connectionStatus,
}) {
  const markerId = useId();
  const reverse = useConnection().fromHandle?.type === "target";
  const [path] = getBezierPath({
    sourceX: fromX,
    sourceY: fromY,
    sourcePosition: fromPosition,
    targetX: toX,
    targetY: toY,
    targetPosition: toPosition,
  });
  const color = connectionStatus === "invalid" ? "#a84232" : "#2864d7";
  return (
    <g>
      <defs>
        <marker
          id={markerId}
          viewBox="-10 -10 20 20"
          refX="5"
          refY="0"
          markerWidth={dependencyArrow.width}
          markerHeight={dependencyArrow.height}
          markerUnits="userSpaceOnUse"
          orient="auto-start-reverse"
        >
          <path
            d="M -5 -4 L 5 0 L -5 4 Z"
            fill={color}
            stroke={color}
            strokeWidth={1}
          />
        </marker>
      </defs>
      <path
        d={path}
        fill="none"
        stroke={color}
        strokeWidth={2.2}
        strokeDasharray={connectionStatus === "valid" ? undefined : "6 4"}
        markerStart={reverse ? `url(#${markerId})` : undefined}
        markerEnd={reverse ? undefined : `url(#${markerId})`}
      />
      <circle cx={fromX} cy={fromY} r={2} fill={color} />
    </g>
  );
}

export function DependencyGuide() {
  const connection = useConnection();
  if (!connection.inProgress) return null;

  const from = connection.fromNode?.data.issue;
  const to = connection.toNode?.data.issue;
  const valid = connection.isValid && to;
  const reverse = connection.fromHandle?.type === "target";
  const prerequisite = reverse ? to : from;
  const dependent = reverse ? from : to;
  const destination = reverse ? "前提カード右端" : "後続カード左端";
  return (
    <Panel
      position="bottom-center"
      className="dependency-direction"
      style={{ pointerEvents: "none" }}
    >
      <div role="status" aria-live="polite">
        <strong>
          {prerequisite ? `前提 #${prerequisite.number}` : "前提を選択"} →{" "}
          {dependent ? `後続 #${dependent.number}` : "後続を選択"}
        </strong>
        <span>
          {valid
            ? `離すと #${dependent.number} の前提に #${prerequisite.number} を追加`
            : to
              ? `ここには接続できません。${destination}の接続点へ`
              : `${destination}の接続点へドラッグ`}
        </span>
      </div>
    </Panel>
  );
}

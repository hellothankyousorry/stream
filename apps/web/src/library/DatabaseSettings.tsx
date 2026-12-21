import { useState } from 'react';
import { newId, isFieldValueValid, spaceTemplateDefinitionSchema } from '@stream/core';
import type {
  FieldDefinition,
  FieldDefinitionInput,
  Node,
  Space,
  Template,
  ViewFilter,
} from '@stream/core';
import { useMutation } from '../lib/hooks';
import { nodeTitle } from './model';
import { useLibraryText } from './i18n';

const propertyTypes = {
  text: '文本',
  number: '数字',
  date: '日期',
  checkbox: '复选',
  select: '单选',
  multiSelect: '多选',
  url: '网址',
  relation: '关联节点',
} satisfies Record<FieldDefinition['dataType'], string>;

function displayValue(
  field: FieldDefinition,
  value: unknown,
  nodes: ReadonlyMap<string, Node>,
): string {
  if (value === null || value === undefined) return '未填写';
  if (field.dataType === 'checkbox') return value === true ? '是' : '否';
  if (field.dataType === 'select')
    return field.options.find((option) => option.id === value)?.label ?? '不可用选项';
  if (field.dataType === 'multiSelect')
    return Array.isArray(value)
      ? field.options
          .filter((option) => value.includes(option.id))
          .map((option) => option.label)
          .join('、')
      : '不可用选项';
  if (field.dataType === 'relation') {
    const node = typeof value === 'string' ? nodes.get(value) : undefined;
    return node ? nodeTitle(node) : '不可用节点';
  }
  return typeof value === 'string' || typeof value === 'number' ? String(value) : '不可用值';
}

export function PropertyChips({
  fields,
  values,
  nodes,
}: {
  fields: FieldDefinition[];
  values: ReadonlyMap<string, unknown> | undefined;
  nodes: ReadonlyMap<string, Node>;
}) {
  const visible = fields.filter((field) => values?.has(field.id));
  return (
    visible.length > 0 && (
      <span className="library-property-chips">
        {visible.map((field) => (
          <span key={field.id}>
            {field.label} · {displayValue(field, values?.get(field.id), nodes)}
          </span>
        ))}
      </span>
    )
  );
}

function ValueInput({
  field,
  label,
  value,
  nodes,
  onChange,
}: {
  field: FieldDefinition;
  label: string;
  value: unknown;
  nodes: ReadonlyMap<string, Node>;
  onChange: (value: unknown) => void;
}) {
  if (field.dataType === 'checkbox')
    return (
      <select
        aria-label={label}
        value={value === null || value === undefined ? '' : value === true ? 'true' : 'false'}
        onChange={(event) =>
          onChange(event.target.value === '' ? null : event.target.value === 'true')
        }
      >
        <option value="">未填写</option>
        <option value="true">是</option>
        <option value="false">否</option>
      </select>
    );
  if (field.dataType === 'select' || field.dataType === 'relation') {
    const options =
      field.dataType === 'select'
        ? field.options
        : [...nodes.values()].map((node) => ({ id: node.id, label: nodeTitle(node) }));
    return (
      <select
        aria-label={label}
        value={typeof value === 'string' ? value : ''}
        onChange={(event) => onChange(event.target.value || null)}
      >
        <option value="">请选择</option>
        {options.map((option) => (
          <option key={option.id} value={option.id}>
            {option.label}
          </option>
        ))}
      </select>
    );
  }
  if (field.dataType === 'multiSelect') {
    return (
      <select
        multiple
        aria-label={label}
        value={
          Array.isArray(value)
            ? value.filter((item): item is string => typeof item === 'string')
            : []
        }
        onChange={(event) =>
          onChange(Array.from(event.target.selectedOptions, (option) => option.value))
        }
      >
        {field.options.map((option) => (
          <option key={option.id} value={option.id}>
            {option.label}
          </option>
        ))}
      </select>
    );
  }
  return (
    <input
      aria-label={label}
      type={
        field.dataType === 'number'
          ? 'number'
          : field.dataType === 'date'
            ? 'date'
            : field.dataType === 'url'
              ? 'url'
              : 'text'
      }
      step={field.dataType === 'number' ? 'any' : undefined}
      value={typeof value === 'number' || typeof value === 'string' ? String(value) : ''}
      onChange={(event) =>
        onChange(
          field.dataType === 'number'
            ? event.target.value === ''
              ? null
              : event.target.valueAsNumber
            : event.target.value,
        )
      }
    />
  );
}

function NodeField({
  field,
  nodeId,
  value,
  nodes,
}: {
  field: FieldDefinition;
  nodeId: string;
  value: unknown;
  nodes: ReadonlyMap<string, Node>;
}) {
  const [draft, setDraft] = useState<unknown>(value);
  const [editing, setEditing] = useState(false);
  const save = useMutation(async (store, next: unknown) => {
    await store.setFieldValue(nodeId, field.id, next);
    return true;
  });
  const clear = useMutation(async (store) => {
    await store.clearFieldValue(nodeId, field.id);
    return true;
  });
  return (
    <div className="library-node-field">
      <div className="library-node-field__name">
        {field.label}
        <small>{propertyTypes[field.dataType]}</small>
      </div>
      {editing ? (
        <form
          onSubmit={async (event) => {
            event.preventDefault();
            if (await save(draft)) setEditing(false);
          }}
        >
          <ValueInput
            field={field}
            label={field.label}
            value={draft}
            nodes={nodes}
            onChange={setDraft}
          />
          <div className="library-actions">
            <button
              type="submit"
              className="btn btn--primary"
              disabled={save.pending || !isFieldValueValid(field, draft)}
            >
              保存
            </button>
            <button type="button" className="btn btn--ghost" onClick={() => setEditing(false)}>
              取消
            </button>
          </div>
        </form>
      ) : (
        <div className="library-node-field__value">
          <button
            type="button"
            className="btn btn--ghost"
            aria-label={`编辑属性 ${field.label}`}
            onClick={() => {
              setDraft(value);
              setEditing(true);
            }}
          >
            {displayValue(field, value, nodes)}
          </button>
          {value !== null && value !== undefined && (
            <button
              type="button"
              className="icon-btn"
              aria-label={`清空 ${field.label}`}
              disabled={clear.pending}
              onClick={() => void clear()}
            >
              ×
            </button>
          )}
        </div>
      )}
      {(save.error || clear.error) && <p role="alert">{save.error || clear.error}</p>}
    </div>
  );
}

export function NodeProperties({
  node,
  fields,
  spaces,
  values,
  nodes,
}: {
  node: Node;
  fields: FieldDefinition[];
  spaces: Space[];
  values: ReadonlyMap<string, unknown> | undefined;
  nodes: ReadonlyMap<string, Node>;
}) {
  const groups = [{ id: null, name: '全局' }, ...spaces];
  return (
    <>
      {groups.map((space) => {
        const group = fields.filter((field) => field.spaceId === space.id);
        return (
          group.length > 0 && (
            <section key={space.id ?? 'global'} className="library-fields">
              <h3 className="inspector__section">{space.name} · 自定义属性</h3>
              {group.map((field) => (
                <NodeField
                  key={`${node.id}:${field.id}`}
                  nodeId={node.id}
                  field={field}
                  value={values?.get(field.id)}
                  nodes={nodes}
                />
              ))}
            </section>
          )
        );
      })}
    </>
  );
}

function AddField({ spaceId }: { spaceId: string }) {
  const [label, setLabel] = useState('');
  const [type, setType] = useState<FieldDefinition['dataType']>('text');
  const [options, setOptions] = useState('');
  const create = useMutation((store, input: FieldDefinitionInput) =>
    store.createFieldDefinition(input),
  );
  const hasOptions = type === 'select' || type === 'multiSelect';
  return (
    <form
      className="library-field-form"
      onSubmit={async (event) => {
        event.preventDefault();
        if (!label.trim()) return;
        const choices = [
          ...new Set(
            options
              .split(/[,，\n]/)
              .map((item) => item.trim())
              .filter(Boolean),
          ),
        ];
        if (hasOptions && choices.length === 0) return;
        const field = await create({
          spaceId,
          key: newId(),
          label: label.trim(),
          dataType: type,
          options: hasOptions ? choices.map((item) => ({ id: newId(), label: item })) : [],
        });
        if (field) {
          setLabel('');
          setOptions('');
        }
      }}
    >
      <label>
        属性名称
        <input
          aria-label="属性名称"
          value={label}
          maxLength={120}
          required
          onChange={(event) => setLabel(event.target.value)}
        />
      </label>
      <label>
        字段类型
        <select
          value={type}
          onChange={(event) => setType(event.target.value as FieldDefinition['dataType'])}
        >
          {Object.entries(propertyTypes).map(([id, name]) => (
            <option key={id} value={id}>
              {name}
            </option>
          ))}
        </select>
      </label>
      {hasOptions && (
        <label>
          选项（逗号分隔）
          <input value={options} required onChange={(event) => setOptions(event.target.value)} />
        </label>
      )}
      <button type="submit" className="btn btn--primary" disabled={create.pending || !label.trim()}>
        添加属性
      </button>
      {create.error && <p role="alert">{create.error}</p>}
    </form>
  );
}

function PropertyFilter({
  space,
  fields,
  nodes,
  onFilter,
}: {
  space: Space;
  fields: FieldDefinition[];
  nodes: ReadonlyMap<string, Node>;
  onFilter: (field: string, filter: ViewFilter | null) => Promise<unknown>;
}) {
  const [fieldId, setFieldId] = useState('');
  const [operator, setOperator] = useState<ViewFilter['operator']>('isSet');
  const [value, setValue] = useState<unknown>(null);
  const field = fields.find((item) => item.id === fieldId);
  const needsValue = operator !== 'isSet' && operator !== 'isEmpty';
  const filterValueField =
    field?.dataType === 'multiSelect' ? { ...field, dataType: 'select' as const } : field;
  const operators: [ViewFilter['operator'], string][] = [
    ['isSet', '已填写'],
    ['isEmpty', '未填写'],
  ];
  if (field?.dataType !== 'multiSelect') operators.push(['eq', '等于'], ['neq', '不等于']);
  if (field?.dataType === 'text' || field?.dataType === 'url' || field?.dataType === 'multiSelect')
    operators.push(['contains', '包含']);
  if (field?.dataType === 'number' || field?.dataType === 'date')
    operators.push(['greaterThan', '大于'], ['lessThan', '小于']);
  return (
    <section className="library-field-settings">
      <h3>属性条件</h3>
      <ul className="library-condition-list">
        {space.view.filters
          .filter((filter) => fields.some((item) => item.id === filter.field))
          .map((filter) => {
            const definition = fields.find((item) => item.id === filter.field);
            return (
              definition && (
                <li key={filter.field}>
                  <span>
                    {definition.label} ·{' '}
                    {filter.operator === 'isSet'
                      ? '已填写'
                      : filter.operator === 'isEmpty'
                        ? '未填写'
                        : `${filter.operator} ${displayValue(definition, filter.value, nodes)}`}
                  </span>
                  <button
                    type="button"
                    className="icon-btn"
                    aria-label={`移除条件 ${definition.label}`}
                    onClick={() => void onFilter(filter.field, null)}
                  >
                    ×
                  </button>
                </li>
              )
            );
          })}
      </ul>
      <form
        className="library-field-form"
        onSubmit={async (event) => {
          event.preventDefault();
          if (
            field &&
            (!needsValue || (filterValueField && isFieldValueValid(filterValueField, value)))
          ) {
            await onFilter(field.id, {
              field: field.id,
              operator,
              ...(needsValue ? { value } : {}),
            });
            setFieldId('');
            setValue(null);
          }
        }}
      >
        <label>
          筛选属性
          <select
            value={fieldId}
            onChange={(event) => {
              setFieldId(event.target.value);
              setOperator('isSet');
              setValue(null);
            }}
          >
            <option value="">选择属性…</option>
            {fields.map((item) => (
              <option key={item.id} value={item.id}>
                {item.label}
              </option>
            ))}
          </select>
        </label>
        {field && (
          <>
            <label>
              条件
              <select
                value={operator}
                onChange={(event) => setOperator(event.target.value as ViewFilter['operator'])}
              >
                {operators.map(([id, label]) => (
                  <option key={id} value={id}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
            {needsValue && filterValueField && (
              <ValueInput
                field={filterValueField}
                label="筛选值"
                value={value}
                nodes={nodes}
                onChange={setValue}
              />
            )}
            <button
              className="btn"
              type="submit"
              disabled={
                needsValue && (!filterValueField || !isFieldValueValid(filterValueField, value))
              }
            >
              保存条件
            </button>
          </>
        )}
      </form>
    </section>
  );
}

export function DatabaseSettings({
  space,
  fields,
  templates,
  nodes,
  onFilter,
}: {
  space: Space;
  fields: FieldDefinition[];
  templates: Template[];
  nodes: ReadonlyMap<string, Node>;
  onFilter: (field: string, filter: ViewFilter | null) => Promise<unknown>;
}) {
  const { tr } = useLibraryText();
  const [templateName, setTemplateName] = useState('');
  const drop = useMutation((store, id: string) => store.deleteFieldDefinition(id));
  const createTemplate = useMutation((store, name: string) =>
    store.createSpaceTemplate(space.id, name),
  );
  const chooseTemplate = useMutation((store, id: string | null) =>
    store.setDefaultSpaceTemplate(space.id, id),
  );
  const own = fields.filter((field) => field.spaceId === space.id);
  const supportedTemplates = templates.filter(
    (template) =>
      template.appliesTo === 'space' &&
      spaceTemplateDefinitionSchema.safeParse(template.definition).success,
  );
  return (
    <details className="library-database-settings">
      <summary>
        {tr('数据库设置', 'Database settings')}{' '}
        <small>
          {own.length} {tr('个属性', 'properties')}
        </small>
      </summary>
      <section className="library-field-settings">
        <h3>{tr('空间属性', 'Space properties')}</h3>
        <ul className="library-condition-list">
          {own.map((field) => (
            <li key={field.id}>
              <span>
                {field.label} · {propertyTypes[field.dataType]}
              </span>
              <button
                type="button"
                className="icon-btn"
                aria-label={`移除属性 ${field.label}`}
                onClick={() => {
                  if (window.confirm(`移除属性「${field.label}」？现有值将保留在删除记录中。`))
                    void drop(field.id);
                }}
              >
                ×
              </button>
            </li>
          ))}
        </ul>
        <AddField spaceId={space.id} />
      </section>
      {fields.length > 0 && (
        <PropertyFilter space={space} fields={fields} nodes={nodes} onFilter={onFilter} />
      )}
      <section className="library-field-settings">
        <h3>{tr('子空间默认模板', 'Default subspace template')}</h3>
        <p className="muted">新子空间将继承模板的属性结构和视图。现有空间不受影响。</p>
        <select
          aria-label="默认模板"
          value={space.workspace.defaultTemplateId ?? ''}
          disabled={chooseTemplate.pending}
          onChange={(event) => void chooseTemplate(event.target.value || null)}
        >
          <option value="">无模板</option>
          {supportedTemplates.map((template) => (
            <option key={template.id} value={template.id}>
              {template.name}
            </option>
          ))}
        </select>
        <form
          className="library-field-form"
          onSubmit={async (event) => {
            event.preventDefault();
            if (templateName.trim() && (await createTemplate(templateName.trim())))
              setTemplateName('');
          }}
        >
          <label>
            保存当前结构为模板
            <input
              aria-label="模板名称"
              required
              maxLength={120}
              value={templateName}
              onChange={(event) => setTemplateName(event.target.value)}
            />
          </label>
          <button
            type="submit"
            className="btn"
            disabled={createTemplate.pending || !templateName.trim()}
          >
            保存模板
          </button>
        </form>
      </section>
      {(drop.error || createTemplate.error || chooseTemplate.error) && (
        <p role="alert">{drop.error || createTemplate.error || chooseTemplate.error}</p>
      )}
    </details>
  );
}

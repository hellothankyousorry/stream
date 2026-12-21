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

import { useLibraryText } from './i18n';
import type { LibraryTranslate } from './i18n';

const propertyTypes = {
  text: ['文本', 'Text'],
  number: ['数字', 'Number'],
  date: ['日期', 'Date'],
  checkbox: ['复选', 'Checkbox'],
  select: ['单选', 'Single select'],
  multiSelect: ['多选', 'Multiple select'],
  url: ['网址', 'URL'],
  relation: ['关联节点', 'Linked node'],
} satisfies Record<FieldDefinition['dataType'], [string, string]>;

const operatorLabels = {
  isSet: ['已填写', 'Is set'],
  isEmpty: ['未填写', 'Is empty'],
  eq: ['等于', 'Equals'],
  neq: ['不等于', 'Does not equal'],
  contains: ['包含', 'Contains'],
  greaterThan: ['大于', 'Greater than'],
  lessThan: ['小于', 'Less than'],
} satisfies Record<ViewFilter['operator'], [string, string]>;

function propertyTypeName(type: FieldDefinition['dataType'], tr: LibraryTranslate): string {
  return tr(...propertyTypes[type]);
}

function operatorName(operator: ViewFilter['operator'], tr: LibraryTranslate): string {
  return tr(...operatorLabels[operator]);
}

function localizedError(error: string, tr: LibraryTranslate): string {
  const messages: Record<string, string> = {
    空间不存在: 'This space no longer exists.',
    属性或内容不存在: 'The property or item no longer exists.',
    内容未归属于该属性所在的空间: 'The item does not belong to the property’s space.',
    属性值与字段类型不匹配: 'The value does not match the property type.',
    请提供有效且不重复的选项: 'Provide valid, unique options.',
    模板不存在或格式不受支持: 'The template is missing or its format is unsupported.',
  };
  return tr(error, messages[error] ?? error);
}
function displayValue(
  field: FieldDefinition,
  value: unknown,
  nodes: ReadonlyMap<string, Node>,
  tr: LibraryTranslate,
): string {
  if (value === null || value === undefined) return tr('未填写', 'Not set');
  if (field.dataType === 'checkbox') return value === true ? tr('是', 'Yes') : tr('否', 'No');
  if (field.dataType === 'select')
    return (
      field.options.find((option) => option.id === value)?.label ??
      tr('不可用选项', 'Unavailable option')
    );
  if (field.dataType === 'multiSelect')
    return Array.isArray(value)
      ? field.options
          .filter((option) => value.includes(option.id))
          .map((option) => option.label)
          .join(tr('、', ', '))
      : tr('不可用选项', 'Unavailable option');
  if (field.dataType === 'relation') {
    const node = typeof value === 'string' ? nodes.get(value) : undefined;
    return node ? node.title || tr('未命名', 'Untitled') : tr('不可用节点', 'Unavailable node');
  }
  return typeof value === 'string' || typeof value === 'number'
    ? String(value)
    : tr('不可用值', 'Unavailable value');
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
  const { tr } = useLibraryText();
  const visible = fields.filter((field) => values?.has(field.id));
  return (
    visible.length > 0 && (
      <span className="library-property-chips">
        {visible.map((field) => (
          <span key={field.id}>
            {field.label} · {displayValue(field, values?.get(field.id), nodes, tr)}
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
  const { tr, title } = useLibraryText();
  if (field.dataType === 'checkbox')
    return (
      <select
        aria-label={label}
        value={value === null || value === undefined ? '' : value === true ? 'true' : 'false'}
        onChange={(event) =>
          onChange(event.target.value === '' ? null : event.target.value === 'true')
        }
      >
        <option value="">{tr('未填写', 'Not set')}</option>
        <option value="true">{tr('是', 'Yes')}</option>
        <option value="false">{tr('否', 'No')}</option>
      </select>
    );
  if (field.dataType === 'select' || field.dataType === 'relation') {
    const options =
      field.dataType === 'select'
        ? field.options
        : [...nodes.values()].map((node) => ({ id: node.id, label: title(node) }));
    return (
      <select
        aria-label={label}
        value={typeof value === 'string' ? value : ''}
        onChange={(event) => onChange(event.target.value || null)}
      >
        <option value="">{tr('请选择', 'Choose…')}</option>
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
  const { tr } = useLibraryText();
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
        <small>{propertyTypeName(field.dataType, tr)}</small>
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
              {tr('保存', 'Save')}
            </button>
            <button type="button" className="btn btn--ghost" onClick={() => setEditing(false)}>
              {tr('取消', 'Cancel')}
            </button>
          </div>
        </form>
      ) : (
        <div className="library-node-field__value">
          <button
            type="button"
            className="btn btn--ghost"
            aria-label={tr(`编辑属性 ${field.label}`, `Edit property ${field.label}`)}
            onClick={() => {
              setDraft(value);
              setEditing(true);
            }}
          >
            {displayValue(field, value, nodes, tr)}
          </button>
          {value !== null && value !== undefined && (
            <button
              type="button"
              className="icon-btn"
              aria-label={tr(`清空 ${field.label}`, `Clear ${field.label}`)}
              disabled={clear.pending}
              onClick={() => void clear()}
            >
              ×
            </button>
          )}
        </div>
      )}
      {(save.error || clear.error) && (
        <p role="alert">{localizedError(save.error || clear.error || '', tr)}</p>
      )}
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
  const { tr } = useLibraryText();
  const groups = [{ id: null, name: tr('全局', 'Global') }, ...spaces];
  return (
    <>
      {groups.map((space) => {
        const group = fields.filter((field) => field.spaceId === space.id);
        return (
          group.length > 0 && (
            <section key={space.id ?? 'global'} className="library-fields">
              <h3 className="inspector__section">
                {space.name} · {tr('自定义属性', 'Custom properties')}
              </h3>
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
  const { tr } = useLibraryText();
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
        {tr('属性名称', 'Property name')}
        <input
          aria-label={tr('属性名称', 'Property name')}
          value={label}
          maxLength={120}
          required
          onChange={(event) => setLabel(event.target.value)}
        />
      </label>
      <label>
        {tr('字段类型', 'Property type')}
        <select
          aria-label={tr('字段类型', 'Property type')}
          value={type}
          onChange={(event) => setType(event.target.value as FieldDefinition['dataType'])}
        >
          {Object.keys(propertyTypes).map((id) => (
            <option key={id} value={id}>
              {propertyTypeName(id as FieldDefinition['dataType'], tr)}
            </option>
          ))}
        </select>
      </label>
      {hasOptions && (
        <label>
          {tr('选项（逗号分隔）', 'Options (comma separated)')}
          <input value={options} required onChange={(event) => setOptions(event.target.value)} />
        </label>
      )}
      <button type="submit" className="btn btn--primary" disabled={create.pending || !label.trim()}>
        {tr('添加属性', 'Add property')}
      </button>
      {create.error && <p role="alert">{localizedError(create.error, tr)}</p>}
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
  const { tr } = useLibraryText();
  const [fieldId, setFieldId] = useState('');
  const [operator, setOperator] = useState<ViewFilter['operator']>('isSet');
  const [value, setValue] = useState<unknown>(null);
  const field = fields.find((item) => item.id === fieldId);
  const needsValue = operator !== 'isSet' && operator !== 'isEmpty';
  const filterValueField =
    field?.dataType === 'multiSelect' ? { ...field, dataType: 'select' as const } : field;
  const operators: ViewFilter['operator'][] = ['isSet', 'isEmpty'];
  if (field?.dataType !== 'multiSelect') operators.push('eq', 'neq');
  if (field?.dataType === 'text' || field?.dataType === 'url' || field?.dataType === 'multiSelect')
    operators.push('contains');
  if (field?.dataType === 'number' || field?.dataType === 'date')
    operators.push('greaterThan', 'lessThan');
  return (
    <section className="library-field-settings">
      <h3>{tr('属性条件', 'Property filters')}</h3>
      <ul className="library-condition-list">
        {space.view.filters
          .filter((filter) => fields.some((item) => item.id === filter.field))
          .map((filter) => {
            const definition = fields.find((item) => item.id === filter.field);
            return (
              definition && (
                <li key={filter.field}>
                  <span>
                    {definition.label} · {operatorName(filter.operator, tr)}
                    {filter.operator !== 'isSet' &&
                      filter.operator !== 'isEmpty' &&
                      ' ' +
                        displayValue(
                          definition.dataType === 'multiSelect' && filter.operator === 'contains'
                            ? { ...definition, dataType: 'select' }
                            : definition,
                          filter.value,
                          nodes,
                          tr,
                        )}
                  </span>
                  <button
                    type="button"
                    className="icon-btn"
                    aria-label={tr(
                      `移除条件 ${definition.label}`,
                      `Remove condition ${definition.label}`,
                    )}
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
          {tr('筛选属性', 'Filter property')}
          <select
            aria-label={tr('筛选属性', 'Filter property')}
            value={fieldId}
            onChange={(event) => {
              setFieldId(event.target.value);
              setOperator('isSet');
              setValue(null);
            }}
          >
            <option value="">{tr('选择属性…', 'Choose a property…')}</option>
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
              {tr('条件', 'Condition')}
              <select
                aria-label={tr('条件', 'Condition')}
                value={operator}
                onChange={(event) => setOperator(event.target.value as ViewFilter['operator'])}
              >
                {operators.map((id) => (
                  <option key={id} value={id}>
                    {operatorName(id, tr)}
                  </option>
                ))}
              </select>
            </label>
            {needsValue && filterValueField && (
              <ValueInput
                field={filterValueField}
                label={tr('筛选值', 'Filter value')}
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
              {tr('保存条件', 'Save condition')}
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
                {field.label} · {propertyTypeName(field.dataType, tr)}
              </span>
              <button
                type="button"
                className="icon-btn"
                aria-label={tr(`移除属性 ${field.label}`, `Remove property ${field.label}`)}
                onClick={() => {
                  if (
                    window.confirm(
                      tr(
                        `移除属性「${field.label}」？现有值将保留在删除记录中。`,
                        `Remove “${field.label}”? Its values remain in the deletion history.`,
                      ),
                    )
                  )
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
        <p className="muted">
          {tr(
            '新子空间将继承模板的属性结构和视图。现有空间不受影响。',
            'New subspaces inherit the template properties and view. Existing spaces are unaffected.',
          )}
        </p>
        <select
          aria-label={tr('默认模板', 'Default template')}
          value={space.workspace.defaultTemplateId ?? ''}
          disabled={chooseTemplate.pending}
          onChange={(event) => void chooseTemplate(event.target.value || null)}
        >
          <option value="">{tr('无模板', 'No template')}</option>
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
            {tr('保存当前结构为模板', 'Save current structure as a template')}
            <input
              aria-label={tr('模板名称', 'Template name')}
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
            {tr('保存模板', 'Save template')}
          </button>
        </form>
      </section>
      {(drop.error || createTemplate.error || chooseTemplate.error) && (
        <p role="alert">
          {localizedError(drop.error || createTemplate.error || chooseTemplate.error || '', tr)}
        </p>
      )}
    </details>
  );
}

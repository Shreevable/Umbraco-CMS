import type { UmbLinkPickerLink } from '../../link-picker-modal/types.js';
import { UMB_LINK_PICKER_MODAL } from '../../link-picker-modal/link-picker-modal.token.js';
import type { UmbLinkPickerDocumentLinksConfig } from '../../link-picker-modal/link-picker-modal.token.js';
import {
	css,
	customElement,
	html,
	ifDefined,
	nothing,
	property,
	repeat,
	state,
	when,
} from '@umbraco-cms/backoffice/external/lit';
import { simpleHashCode } from '@umbraco-cms/backoffice/observable-api';
import { umbConfirmModal } from '@umbraco-cms/backoffice/modal';
import { UmbChangeEvent } from '@umbraco-cms/backoffice/event';
import { UmbLitElement } from '@umbraco-cms/backoffice/lit-element';
import {
	UmbDocumentItemRepository,
	UmbDocumentUrlRepository,
	UmbDocumentUrlsDataResolver,
} from '@umbraco-cms/backoffice/document';
import { UmbMediaItemRepository, UmbMediaUrlRepository } from '@umbraco-cms/backoffice/media';
import { UmbModalRouteRegistrationController } from '@umbraco-cms/backoffice/router';
import { UmbSorterController } from '@umbraco-cms/backoffice/sorter';
import { UmbEntityInputInteractionMemoryManager } from '@umbraco-cms/backoffice/entity';
import { UmbInteractionMemoryScopeContext } from '@umbraco-cms/backoffice/interaction-memory';
import type { UmbInteractionMemoryModel } from '@umbraco-cms/backoffice/interaction-memory';
import type { UmbModalRouteBuilder } from '@umbraco-cms/backoffice/router';
import type { UUIModalSidebarSize } from '@umbraco-cms/backoffice/external/uui';
import { UMB_VALIDATION_EMPTY_LOCALIZATION_KEY, UmbFormControlMixin } from '@umbraco-cms/backoffice/validation';

/**
 * @element umb-input-multi-url
 * @fires change - when the value of the input changes
 * @fires blur - when the input loses focus
 * @fires focus - when the input gains focus
 */
@customElement('umb-input-multi-url')
export class UmbInputMultiUrlElement extends UmbFormControlMixin<string, typeof UmbLitElement, undefined>(
	UmbLitElement,
) {
	#sorter = new UmbSorterController<UmbLinkPickerLink>(this, {
		getUniqueOfElement: (element) => {
			return element.id;
		},
		getUniqueOfModel: (modelEntry) => {
			return this.#getUnique(modelEntry);
		},
		identifier: 'Umb.SorterIdentifier.InputMultiUrl',
		itemSelector: 'uui-ref-node',
		containerSelector: 'uui-ref-list',
		onChange: ({ model }) => {
			this.urls = model;
			this.#dispatchChangeEvent();
		},
	});

	protected override getFormElement() {
		return undefined;
	}

	/**
	 * This is a minimum amount of selected items in this input.
	 * @type {number}
	 * @attr
	 * @default undefined
	 */
	@property({ type: Number })
	min?: number;

	/**
	 * Min validation message.
	 * @type {string}
	 * @attr
	 * @default
	 */
	@property({ type: String, attribute: 'min-message' })
	minMessage = 'This field needs more items';

	/**
	 * This is a maximum amount of selected items in this input.
	 * @type {number}
	 * @attr
	 * @default undefined
	 */
	@property({ type: Number })
	max?: number;

	/**
	 * Max validation message.
	 * @type {string}
	 * @attr
	 * @default
	 */
	@property({ type: String, attribute: 'max-message' })
	maxMessage = 'This field exceeds the allowed amount of items';

	/**
	 @attr 'hide-anchor'
	 */
	@property({ type: Boolean, attribute: 'hide-anchor' })
	hideAnchor?: boolean;

	@property({ type: Object, attribute: false })
	documentLinksConfig?: UmbLinkPickerDocumentLinksConfig;

	/**
	 * @type {UUIModalSidebarSize}
	 * @attr
	 * @default "small"
	 */
	@property()
	overlaySize?: UUIModalSidebarSize;

	/**
	 * @type {Array<UmbLinkPickerLink>}
	 * @default
	 */
	@property({ attribute: false })
	set urls(data: Array<UmbLinkPickerLink>) {
		data ??= [];
		this.#urls = [...data]; // Unfreeze data coming from State, so we can manipulate it.
		super.value = this.#urls.map((x) => x.url).join(',');
		this.#sorter.setModel(this.#urls);
		this.#populateLinksNameAndUrl();
	}
	get urls(): Array<UmbLinkPickerLink> {
		return this.#urls;
	}

	#urls: Array<UmbLinkPickerLink> = [];

	#documentItemRepository = new UmbDocumentItemRepository(this);
	#documentUrlRepository = new UmbDocumentUrlRepository(this);

	#mediaItemRepository = new UmbMediaItemRepository(this);
	#mediaUrlRepository = new UmbMediaUrlRepository(this);

	/**
	 * Sets the input to readonly mode, meaning value cannot be changed but still able to read and select its content.
	 * @type {boolean}
	 * @attr
	 * @default
	 */
	@property({ type: Boolean, reflect: true })
	public get readonly() {
		return this.#readonly;
	}
	public set readonly(value) {
		this.#readonly = value;

		if (this.#readonly) {
			this.#sorter.disable();
		} else {
			this.#sorter.enable();
		}
	}
	#readonly = false;
	@property({ type: Boolean })
	required = false;
	@property({ type: String })
	requiredMessage = UMB_VALIDATION_EMPTY_LOCALIZATION_KEY;

	/**
	 * The memories held by the link picker modal opened from this input, e.g. the last-used media
	 * folder. Bridged from the interaction-memory scope this input provides.
	 * @type {(Array<UmbInteractionMemoryModel> | undefined)}
	 * @attr
	 */
	@property({ type: Array, attribute: false })
	public get interactionMemories(): Array<UmbInteractionMemoryModel> | undefined {
		return this.#interactionMemoryBridge.getMemories();
	}
	public set interactionMemories(value: Array<UmbInteractionMemoryModel> | undefined) {
		this.#interactionMemoryBridge.setMemories(value);
	}

	@state()
	private _modalRoute?: UmbModalRouteBuilder;

	@state()
	private _resolvedLinkNames: Array<{ unique: string; name: string }> = [];

	@state()
	private _resolvedLinkUrls: Array<{ unique: string; url: string }> = [];

	#linkPickerModal;

	// Holds what the link picker modal remembers between opens. The modal is rendered in the modal
	// portal, not as a descendant of this element, so context is the only channel that reaches it;
	// upwards it is a property and an `interaction-memories-change` event.
	#interactionMemoryScope = new UmbInteractionMemoryScopeContext(this);
	#interactionMemoryBridge = new UmbEntityInputInteractionMemoryManager(this, this.#interactionMemoryScope.memory);

	constructor() {
		super();

		this.addValidator(
			'valueMissing',
			() => this.requiredMessage,
			() => !this.readonly && this.required && this.urls.length === 0,
		);

		this.addValidator(
			'rangeUnderflow',
			() => this.minMessage,
			() => !!this.min && this.urls.length < this.min,
		);
		this.addValidator(
			'rangeOverflow',
			() => this.maxMessage,
			() => !!this.max && this.urls.length > this.max,
		);

		this.#linkPickerModal = new UmbModalRouteRegistrationController(this, UMB_LINK_PICKER_MODAL)
			.addAdditionalPath(`:index`)
			.onSetup((params) => {
				// Get index:
				const indexParam = params.index;
				if (!indexParam) return false;
				let index: number | null = parseInt(params.index);
				if (Number.isNaN(index)) return false;

				// Use the index to find data:
				let data: UmbLinkPickerLink | null = null;
				if (index >= 0 && index < this.urls.length) {
					data = this.#getItemByIndex(index);
				} else {
					// If not then make a new pick:
					index = null;
				}

				return {
					modal: {
						size: this.overlaySize || 'small',
					},
					data: {
						index: index,
						isNew: index === null,
						config: {
							hideAnchor: this.hideAnchor,
							documentLinksConfig: this.documentLinksConfig,
						},
					},
					value: {
						link: {
							icon: data?.icon,
							name: data?.name,
							published: data?.published,
							queryString: data?.queryString,
							target: data?.target,
							trashed: data?.trashed,
							type: data?.type,
							unique: data?.unique,
							url: data?.url,
							culture: data?.culture,
						},
					},
				};
			})
			.onSubmit((value) => {
				if (!value) return;
				this.#setSelection(value.link, this.#linkPickerModal.modalContext?.data.index ?? null);
			})
			.observeRouteBuilder((routeBuilder) => {
				this._modalRoute = routeBuilder;
			});
	}

	// Reordering the list must never trigger this: an item's resolved name/url is keyed by `unique` and
	// stays valid regardless of position, so this only ever needs to resolve uniques it hasn't seen before.
	#populateLinksNameAndUrl() {
		const currentUniques = new Set(this.#urls.map((link) => link.unique).filter((unique) => !!unique));

		// Drop entries for items no longer in the list; keep everything else so already-resolved
		// items never blank out while new/removed items are being resolved.
		this._resolvedLinkNames = this._resolvedLinkNames.filter((entry) => currentUniques.has(entry.unique));
		this._resolvedLinkUrls = this._resolvedLinkUrls.filter((entry) => currentUniques.has(entry.unique));

		const resolvedNameUniques = new Set(this._resolvedLinkNames.map((entry) => entry.unique));
		const resolvedUrlUniques = new Set(this._resolvedLinkUrls.map((entry) => entry.unique));

		const documentUniquesNeedingName: Array<string> = [];
		const documentUniquesNeedingUrl: Array<string> = [];
		const mediaUniquesNeedingName: Array<string> = [];
		const mediaUniquesNeedingUrl: Array<string> = [];

		for (const link of this.#urls) {
			if (!link.unique) continue;

			const needsName = (!link.name || link.name.length === 0) && !resolvedNameUniques.has(link.unique);
			const needsUrl = !resolvedUrlUniques.has(link.unique);

			if (link.type === 'document') {
				if (needsName) documentUniquesNeedingName.push(link.unique);
				if (needsUrl) documentUniquesNeedingUrl.push(link.unique);
			} else if (link.type === 'media') {
				if (needsName) mediaUniquesNeedingName.push(link.unique);
				if (needsUrl) mediaUniquesNeedingUrl.push(link.unique);
			}
		}

		if (documentUniquesNeedingName.length) this.#resolveDocumentNames(documentUniquesNeedingName);
		if (documentUniquesNeedingUrl.length) this.#resolveDocumentUrls(documentUniquesNeedingUrl);
		if (mediaUniquesNeedingName.length) this.#resolveMediaNames(mediaUniquesNeedingName);
		if (mediaUniquesNeedingUrl.length) this.#resolveMediaUrls(mediaUniquesNeedingUrl);
	}

	async #resolveDocumentNames(uniques: Array<string>) {
		const { data } = await this.#documentItemRepository.requestItems(uniques);
		if (!data) return;
		// TODO: [v17] Review usage of `item.variants[0].name` as this needs to be implemented properly! [LK]
		const resolved = data.map((item) => ({ unique: item.unique, name: item.variants[0].name }));
		this._resolvedLinkNames = [...this._resolvedLinkNames, ...resolved];
	}

	async #resolveMediaNames(uniques: Array<string>) {
		const { data } = await this.#mediaItemRepository.requestItems(uniques);
		if (!data) return;
		const resolved = data.map((item) => ({ unique: item.unique, name: item.name }));
		this._resolvedLinkNames = [...this._resolvedLinkNames, ...resolved];
	}

	async #resolveMediaUrls(uniques: Array<string>) {
		const { data } = await this.#mediaUrlRepository.requestItems(uniques);
		if (!data) return;
		const resolved = data.map((item) => ({ unique: item.unique, url: item.url ?? '' }));
		this._resolvedLinkUrls = [...this._resolvedLinkUrls, ...resolved];
	}

	async #resolveDocumentUrls(uniques: Array<string>) {
		const { data } = await this.#documentUrlRepository.requestItems(uniques);
		if (!data) return;

		// Each document's urls are filtered to the current culture via its own resolver instance:
		// sharing one mutable resolver across concurrently-resolving documents would let their
		// setData/getUrls calls race and corrupt each other's result.
		const resolved = await Promise.all(
			data.map(async (item) => {
				const resolver = new UmbDocumentUrlsDataResolver(this);
				resolver.setData(item.urls);
				const resolvedUrls = await resolver.getUrls();
				resolver.destroy();
				return { unique: item.unique, url: resolvedUrls?.[0]?.url ?? '' };
			}),
		);

		this._resolvedLinkUrls = [...this._resolvedLinkUrls, ...resolved];
	}

	async #requestRemoveItem(index: number, name?: string) {
		const item = this.#urls[index];
		if (!item) throw new Error('Could not find item at index: ' + index);

		await umbConfirmModal(this, {
			color: 'danger',
			headline: `Remove ${name || item.name || 'item'}?`,
			content: 'Are you sure you want to remove this item?',
			confirmLabel: '#general_remove',
		});

		this.#removeItem(index);
	}

	#removeItem(index: number) {
		this.urls.splice(index, 1);
		this.#dispatchChangeEvent();
	}

	#getItemByIndex(index: number) {
		return this.urls[index];
	}

	#getUnique(link: UmbLinkPickerLink): string {
		return 'x' + simpleHashCode(JSON.stringify(link)).toString(16);
	}

	#setSelection(selection: UmbLinkPickerLink, index: number | null) {
		if (index !== null && index >= 0) {
			this.urls[index] = selection;
		} else {
			this.urls.push(selection);
		}

		this.#dispatchChangeEvent();
	}

	#dispatchChangeEvent() {
		super.value = this.#urls.map((x) => x.url).join(',');
		this.requestUpdate();
		this.dispatchEvent(new UmbChangeEvent());
	}

	#getResolvedItemName(link: UmbLinkPickerLink): string {
		return (link.name || this._resolvedLinkNames.find((name) => name.unique === link.unique)?.name) ?? '';
	}

	#getResolvedItemUrl(link: UmbLinkPickerLink): string {
		const baseUrl = link.culture
			? (link.url ?? '')
			: (this._resolvedLinkUrls.find((url) => url.unique === link.unique)?.url ?? link.url ?? '');
		return baseUrl + (link.queryString || '');
	}

	override render() {
		return html`${this.#renderItems()} ${this.#renderAddButton()}`;
	}

	#renderAddButton() {
		if (this.max === 1 && this.urls && this.urls.length >= this.max) return nothing;
		if (this.readonly && this.urls.length > 0) {
			return nothing;
		} else {
			return html`
				<uui-button
					id="btn-add"
					look="placeholder"
					label=${this.localize.term('general_add')}
					.href=${this._modalRoute?.({ index: -1 })}
					?disabled=${this.readonly}></uui-button>
			`;
		}
	}

	#renderItems() {
		if (!this.urls) return;
		return html`
			<uui-ref-list>
				${repeat(
					this.urls,
					(link) => link.unique,
					(link, index) => this.#renderItem(link, index),
				)}
			</uui-ref-list>
		`;
	}

	#renderItem(link: UmbLinkPickerLink, index: number) {
		const unique = this.#getUnique(link);
		const href = this.readonly ? undefined : (this._modalRoute?.({ index }) ?? undefined);
		const name = this.#getResolvedItemName(link);
		const url = this.#getResolvedItemUrl(link);

		return html`
			<uui-ref-node
				id=${unique}
				href=${ifDefined(href)}
				name=${name || url}
				detail=${ifDefined(name ? url : undefined)}
				?readonly=${this.readonly}
				?standalone=${this.max === 1 && this.urls?.length === 1}>
				<umb-icon slot="icon" name=${link.icon || 'icon-link'}></umb-icon>
				${when(
					!this.readonly,
					() => html`
						<uui-action-bar slot="actions">
							<uui-button
								label=${this.localize.term('general_remove')}
								@click=${() => this.#requestRemoveItem(index, name)}></uui-button>
						</uui-action-bar>
					`,
				)}
			</uui-ref-node>
		`;
	}

	static override styles = [
		css`
			#btn-add {
				width: 100%;
			}

			uui-ref-list:not(:has(:nth-child(1))) {
				margin-top: -20px;
				padding-top: 20px;
			}
		`,
	];
}

declare global {
	interface HTMLElementTagNameMap {
		'umb-input-multi-url': UmbInputMultiUrlElement;
	}
}

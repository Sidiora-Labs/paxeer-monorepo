import type { HTMLChakraProps } from '@chakra-ui/react';
import { chakra, Center } from '@chakra-ui/react';
import React from 'react';
import type { ChangeEvent, FormEvent, FocusEvent } from 'react';

import useIsMobile from 'lib/hooks/useIsMobile';
import { IconButton } from 'toolkit/chakra/icon-button';
import { Input } from 'toolkit/chakra/input';
import { ClearButton } from 'toolkit/components/buttons/ClearButton';
import IconSvg from 'ui/shared/IconSvg';

import type { Filter } from './SearchFilter';
import SearchFilter from './SearchFilter';
import { SEARCH_LABEL, SEARCH_PLACEHOLDER, SEARCH_PROMPT } from './searchPrompt';
import useSearchShortcut from './useSearchShortcut';

interface Props extends Omit<HTMLChakraProps<'form'>, 'onChange'> {
  onChange?: (value: string) => void;
  onSubmit?: (event: FormEvent<HTMLFormElement>) => void;
  onBlur?: (event: FocusEvent<HTMLFormElement>) => void;
  onFocus?: () => void;
  onHide?: () => void;
  onClear?: () => void;
  onFormClick?: (event: React.MouseEvent<HTMLFormElement>) => void;
  isHeroBanner?: boolean;
  compact?: boolean;
  filter?: Filter;
  onFilterChange?: (filter: Filter) => void;
  isSuggestOpen?: boolean;
  suggestionId?: string;
  value?: string;
  readOnly?: boolean;
}

const SearchBarInput = (
  { filter, onFilterChange,
    onChange, onSubmit, isHeroBanner, compact, isSuggestOpen, suggestionId, onFocus, onBlur, onHide, onClear, onFormClick, value, readOnly, ...rest }: Props,
  ref: React.ForwardedRef<HTMLFormElement>,
) => {
  const innerRef = React.useRef<HTMLFormElement>(null);
  React.useImperativeHandle(ref, () => innerRef.current as HTMLFormElement, []);
  const isMobile = useIsMobile();
  const isHero = Boolean(isHeroBanner && !compact);
  const heroHeight = isMobile ? '50px' : '52px';
  const focusSearch = React.useCallback(() => {
    innerRef.current?.querySelector('input')?.focus();
  }, []);
  useSearchShortcut(innerRef, focusSearch);

  const handleChange = React.useCallback((event: ChangeEvent<HTMLInputElement>) => {
    onChange?.(event.target.value);
  }, [ onChange ]);

  const handleKeyDown = React.useCallback((event: React.KeyboardEvent<HTMLFormElement>) => {
    if (event.key === 'Escape' && isSuggestOpen) {
      event.preventDefault();
      innerRef.current?.querySelector('input')?.blur();
      onHide?.();
    }
  }, [ isSuggestOpen, onHide ]);

  const foreground = isHero ? 'theme.text.primary._light' : 'text.primary';

  return (
    <chakra.form
      ref={ innerRef }
      role="search"
      aria-label="Explorer search"
      onKeyDown={ handleKeyDown }
      noValidate
      onSubmit={ onSubmit }
      onBlur={ onBlur }
      onClick={ onFormClick }
      display="flex"
      alignItems="center"
      w="100%"
      minW={ 0 }
      h={ isHero ? heroHeight : '38px' }
      bg={ isHero ? 'theme.onAccent._light' : 'surface' }
      color={ foreground }
      borderRadius="8px"
      borderWidth="1px"
      borderColor={ isHero ? 'transparent' : 'hairline' }
      _focusWithin={{ borderColor: 'accent' }}
      position="relative"
      zIndex={ isSuggestOpen ? 'modal' : 'auto' }
      { ...rest }
    >
      { isHero && onFilterChange && !isMobile ? (
        <SearchFilter value={ filter ?? 'all' } onChange={ onFilterChange }/>
      ) : !isHero && <IconSvg aria-hidden name="search" boxSize={ 5 } ml={ 3 } flexShrink={ 0 }/> }
      <Input
        minW={ 0 }
        flex={ 1 }
        size="md"
        name="q"
        aria-controls={ isSuggestOpen ? suggestionId : undefined }
        aria-haspopup="dialog"
        type="search"
        css={{ '&::-webkit-search-cancel-button': { display: 'none' } }}
        autoCapitalize="none"
        spellCheck={ false }
        h="full"
        minH={ 0 }
        py={ 0 }
        px={ 3 }
        borderWidth={ 0 }
        borderRadius={ 0 }
        aria-label={ isHero ? 'Search' : SEARCH_LABEL }
        placeholder={ isHero ? SEARCH_PLACEHOLDER : SEARCH_PROMPT }
        value={ value }
        onChange={ handleChange }
        onFocus={ onFocus }
        tabIndex={ readOnly ? -1 : 0 }
        color={ foreground }
        bg="transparent"
        fontSize={{ base: '16px', lg: '14px' }}
        _placeholder={{ color: isHero ? 'theme.text.secondary._light' : 'text.muted' }}
        _focus={{ boxShadow: 'none', outline: 'none' }}
        readOnly={ readOnly }
        enterKeyHint="search"
      />
      { value && <ClearButton onClick={ onClear } visible color={ foreground } mr={ 2 }/> }
      { isHero && (
        <IconButton type="submit" aria-label="Submit search" variant="plain" boxSize={ isMobile ? '44px' : '36px' } minH={ 0 } mr={ isMobile ? '3px' : '7px' }>
          <Center as="span" boxSize="36px" borderRadius="8px" bg="accent" color="onAccent">
            <IconSvg name="search" aria-hidden boxSize={ 5 }/>
          </Center>
        </IconButton>
      ) }
      { !isMobile && !isHero && <Center as="kbd" boxSize={ 5 } mr={ 2 } color="text.muted" borderRadius="sm" borderWidth="1px">/</Center> }
    </chakra.form>
  );
};

export default React.memo(React.forwardRef(SearchBarInput));
